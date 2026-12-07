import type { Document } from "mongodb";
import { DatabaseOperationException } from "@/entities/exceptions";
import type { AwardStatus } from "@/entities/Award";
import type { BidStatus } from "@/entities/Bid";
import type { ContractStatus } from "@/entities/Contract";
import type { MilestoneStatus } from "@/entities/ContractMilestone";
import type { TenderStatus } from "@/entities/Tender";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type {
  AnalyticsRepositoryInterface, AnalyticsScope, AwardRow, BidSummary, ContractEndingRow, ContractRow, DateRange, Granularity, MilestoneCounts, MilestoneRow,
  PerformanceRow, Rows, SeriesPoint, StatusCounts, SupplierActivityRow, SupplierCounts, TenderBidRow, TenderRow,
} from "@/interfaces/repositories/AnalyticsRepositoryInterface";
import { AWARDS_COLLECTION } from "./MongoAwardRepository";
import { BIDS_COLLECTION } from "./MongoBidRepository";
import { COMMITTEE_ASSIGNMENTS_COLLECTION } from "./MongoCommitteeAssignmentRepository";
import { CONTRACTS_COLLECTION, MILESTONES_COLLECTION, PERFORMANCE_COLLECTION } from "./MongoContractRepositories";
import { SUPPLIERS_COLLECTION } from "./MongoSupplierRepository";
import { TENDERS_COLLECTION } from "./MongoTenderRepository";
import { describeDriverError } from "./mongoErrors";

const TENDER_STATUSES: readonly TenderStatus[] = ["Draft", "Published", "Closed", "Awarded", "Cancelled"];
const BID_STATUSES: readonly BidStatus[] = ["Submitted", "Under Evaluation", "Accepted", "Rejected", "Withdrawn"];
const AWARD_STATUSES: readonly AwardStatus[] = ["PendingApproval", "Approved", "Rejected", "ReturnedForReevaluation"];
const CONTRACT_STATUSES: readonly ContractStatus[] = ["Draft", "Active", "Completed", "Terminated", "Suspended"];
const MILESTONE_STATUSES: readonly MilestoneStatus[] = ["Pending", "In Progress", "Completed", "Rejected"];
/** Bids of a tender are sealed until it is Closed or Awarded (the same rule as BidSubmissionUseCase). */
const UNSEALED = ["Closed", "Awarded"];

function counts<S extends string>(order: readonly S[], rows: Document[]): StatusCounts<S> {
  const out = Object.fromEntries(order.map((s) => [s, 0])) as StatusCounts<S>;
  for (const r of rows) if ((order as readonly string[]).includes(r._id as string)) out[r._id as S] = r.n as number;
  return out;
}
const dateMatch = (field: string, range: DateRange): Document => {
  const c: Document = {};
  if (range.from !== null) c.$gte = range.from;
  if (range.to !== null) c.$lt = range.to;
  return Object.keys(c).length === 0 ? {} : { [field]: c };
};
function bucket(field: string, g: Granularity, timeZone: string): Document {
  if (g === "day") return { $dateToString: { format: "%Y-%m-%d", date: field, timezone: timeZone } };
  if (g === "month") return { $dateToString: { format: "%Y-%m", date: field, timezone: timeZone } };
  return { $dateToString: { format: "%Y-%m-%d", timezone: timeZone, date: { $dateTrunc: { date: field, unit: "week", startOfWeek: "monday", timezone: timeZone } } } };
}
const capped = <T>(rows: T[], limit: number): Rows<T> => ({ rows: rows.slice(0, limit), truncated: rows.length > limit });

/**
 * MongoDB implementation of the Stage 9 read-only reporting queries. Every figure is computed by an aggregation INSIDE the database (only small
 * grouped results or capped row lists come back) and every scope restriction is part of the pipeline's filters, so out-of-scope records are never
 * read into the application. It only ever reads; it has no write operation. Works on a standalone server and on a replica set.
 * Existing indexes are reused: tenders (brokerId, createdAt) and _id; bids (tenderId,...) and (supplierId, submissionDate); contracts and
 * milestones by _id for the joins. No new index was added (see the README performance notes).
 */
export class MongoAnalyticsRepository implements AnalyticsRepositoryInterface {
  readonly #connection: MongoDBConnection;
  constructor(connection: MongoDBConnection) {
    this.#connection = connection;
  }

  async #run<R>(operation: (db: Awaited<ReturnType<MongoDBConnection["getDatabase"]>>) => Promise<R>): Promise<R> {
    try {
      return await operation(await this.#connection.getDatabase());
    } catch (error) {
      if (error instanceof DatabaseOperationException) throw error;
      throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
    }
  }

  /** The tenders a committee member may work on: Active assignment with a "no conflict" declaration. */
  async #countedTenderIds(db: Awaited<ReturnType<MongoDBConnection["getDatabase"]>>, evaluatorId: string): Promise<string[]> {
    const rows = await db.collection(COMMITTEE_ASSIGNMENTS_COLLECTION).find({ evaluatorId, status: "Active", "declaration.hasConflict": false }, { projection: { tenderId: 1 } }).limit(5000).toArray();
    return rows.map((r) => r.tenderId as string);
  }

  /** Filter on the tenders collection (or on `t.` fields after a join, via `prefix`). */
  async #tenderFilter(db: Awaited<ReturnType<MongoDBConnection["getDatabase"]>>, scope: AnalyticsScope, prefix = ""): Promise<Document> {
    const p = (f: string) => `${prefix}${f}`;
    switch (scope.kind) {
      case "all": return {};
      case "broker": return { [p("brokerId")]: scope.brokerId };
      case "committee": return { [p("_id")]: { $in: await this.#countedTenderIds(db, scope.evaluatorId) } };
      case "supplier": return { [p("status")]: "Published" }; // the existing rule: a Supplier sees Published tenders only
    }
  }

  /** Filter on the contracts collection (or on `c.` fields after a join). The Committee has no contract access. */
  #contractFilter(scope: AnalyticsScope, prefix = ""): Document {
    const p = (f: string) => `${prefix}${f}`;
    switch (scope.kind) {
      case "all": return {};
      case "broker": return { [p("brokerId")]: scope.brokerId };
      case "supplier": return scope.supplierId === null ? { [p("_id")]: { $in: [] } } : { [p("supplierId")]: scope.supplierId, [p("status")]: { $ne: "Draft" } };
      case "committee": return { [p("_id")]: { $in: [] } };
    }
  }

  /** Bids in scope inside the range, with their tender joined as `t`. Staff/committee: unsealed tenders only; committee: no withdrawn bids. */
  /** Bid pipeline. Run it with `#bidCollection(scope)`: a Supplier's own bids start on the bids collection, staff/committee start on the tenders collection. */
  async #bidStages(db: Awaited<ReturnType<MongoDBConnection["getDatabase"]>>, scope: AnalyticsScope, range: DateRange): Promise<Document[] | null> {
    if (scope.kind === "supplier") {
      if (scope.supplierId === null) return null;
      return [{ $match: { supplierId: scope.supplierId, ...dateMatch("submissionDate", range) } }, { $lookup: { from: TENDERS_COLLECTION, localField: "tenderId", foreignField: "_id", as: "t", pipeline: [{ $project: { title: 1, status: 1 } }] } }, { $unwind: { path: "$t", preserveNullAndEmptyArrays: true } }];
    }
    // Starts from the SCOPED, UNSEALED tenders (indexed by brokerId / _id) and joins their bids through the (tenderId, ...) index, so a broker's
    // dashboard never walks other brokers' bids. The result has the same shape as a bid document plus the joined tender as `t`.
    const tenderCond = await this.#tenderFilter(db, scope);
    return [
      { $match: { ...tenderCond, status: { $in: UNSEALED } } },
      { $project: { title: 1, status: 1 } },
      { $lookup: { from: BIDS_COLLECTION, localField: "_id", foreignField: "tenderId", as: "b", pipeline: [{ $match: { ...dateMatch("submissionDate", range), ...(scope.kind === "committee" ? { status: { $ne: "Withdrawn" } } : {}) } }] } },
      { $unwind: "$b" },
      { $replaceRoot: { newRoot: { $mergeObjects: ["$b", { t: { _id: "$_id", title: "$title", status: "$status" } }] } } },
    ];
  }

  #bidCollection(scope: AnalyticsScope): string { return scope.kind === "supplier" ? BIDS_COLLECTION : TENDERS_COLLECTION; }

  tenderStatusCounts(scope: AnalyticsScope, range: DateRange) {
    return this.#run(async (db) => {
      const rows = await db.collection(TENDERS_COLLECTION).aggregate([{ $match: { ...(await this.#tenderFilter(db, scope)), ...dateMatch("createdAt", range) } }, { $group: { _id: "$status", n: { $sum: 1 } } }]).toArray();
      return counts(TENDER_STATUSES, rows);
    });
  }

  tenderCreatedSeries(scope: AnalyticsScope, range: DateRange, granularity: Granularity, timeZone: string): Promise<SeriesPoint[]> {
    return this.#run(async (db) => {
      const rows = await db.collection(TENDERS_COLLECTION).aggregate([{ $match: { ...(await this.#tenderFilter(db, scope)), ...dateMatch("createdAt", range) } }, { $group: { _id: bucket("$createdAt", granularity, timeZone), n: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray();
      return rows.map((r) => ({ bucket: r._id as string, count: r.n as number }));
    });
  }

  bidSummary(scope: AnalyticsScope, range: DateRange, granularity: Granularity, timeZone: string): Promise<BidSummary> {
    return this.#run(async (db) => {
      const stages = await this.#bidStages(db, scope, range);
      const empty: BidSummary = { total: 0, byStatus: counts(BID_STATUSES, []), byCompliance: { Compliant: 0, NonCompliant: 0 }, trend: [], sealedTenders: 0 };
      const sealedTenders = scope.kind === "supplier" ? 0 : await db.collection(TENDERS_COLLECTION).countDocuments({ ...(await this.#tenderFilter(db, scope)), status: "Published" });
      if (stages === null) return empty;
      const [facet] = await db.collection(this.#bidCollection(scope)).aggregate([...stages, { $facet: {
        status: [{ $group: { _id: "$status", n: { $sum: 1 } } }],
        compliance: [{ $group: { _id: "$complianceStatus", n: { $sum: 1 } } }],
        trend: [{ $group: { _id: bucket("$submissionDate", granularity, timeZone), n: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      } }]).toArray();
      const byStatus = counts(BID_STATUSES, (facet?.status as Document[]) ?? []);
      const comp = counts(["Compliant", "NonCompliant"] as const, (facet?.compliance as Document[]) ?? []);
      return { total: Object.values(byStatus).reduce((a, b) => a + b, 0), byStatus, byCompliance: comp, trend: ((facet?.trend as Document[]) ?? []).map((r) => ({ bucket: r._id as string, count: r.n as number })), sealedTenders };
    });
  }

  bidsByTender(scope: AnalyticsScope, range: DateRange, limit: number): Promise<TenderBidRow[]> {
    return this.#run(async (db) => {
      if (scope.kind === "supplier") return []; // another supplier's participation is competitor information
      const stages = await this.#bidStages(db, scope, range);
      if (stages === null) return [];
      const rows = await db.collection(this.#bidCollection(scope)).aggregate([...stages, { $group: { _id: "$tenderId", title: { $first: "$t.title" }, status: { $first: "$t.status" }, received: { $sum: 1 }, withdrawn: { $sum: { $cond: [{ $eq: ["$status", "Withdrawn"] }, 1, 0] } } } }, { $sort: { received: -1, title: 1, _id: 1 } }, { $limit: limit }]).toArray();
      return rows.map((r) => ({ title: r.title as string, status: r.status as TenderStatus, received: r.received as number, withdrawn: r.withdrawn as number }));
    });
  }

  /** Pipeline giving ONE row per tender: its most recently created award, filtered by the range and the tender scope, with the tender as `t`. */
  async #currentAwardStages(db: Awaited<ReturnType<MongoDBConnection["getDatabase"]>>, scope: AnalyticsScope, range: DateRange): Promise<Document[] | null> {
    if (scope.kind === "supplier") return null; // Suppliers have no access to awards (evaluation:read is refused)
    return [
      { $sort: { createdAt: -1, _id: -1 } },
      { $group: { _id: "$tenderId", awardId: { $first: "$_id" }, status: { $first: "$status" }, createdAt: { $first: "$createdAt" }, updatedAt: { $first: "$updatedAt" } } },
      { $match: dateMatch("createdAt", range) },
      { $lookup: { from: TENDERS_COLLECTION, localField: "_id", foreignField: "_id", as: "t", pipeline: [{ $project: { title: 1, brokerId: 1 } }] } },
      { $unwind: "$t" },
      ...(scope.kind === "all" ? [] : [{ $match: await this.#tenderFilter(db, scope, "t.") }]),
    ];
  }

  awardStatusCounts(scope: AnalyticsScope, range: DateRange) {
    return this.#run(async (db) => {
      const stages = await this.#currentAwardStages(db, scope, range);
      if (stages === null) return counts(AWARD_STATUSES, []);
      return counts(AWARD_STATUSES, await db.collection(AWARDS_COLLECTION).aggregate([...stages, { $group: { _id: "$status", n: { $sum: 1 } } }]).toArray());
    });
  }

  contractStatusCounts(scope: AnalyticsScope, range: DateRange) {
    return this.#run(async (db) => counts(CONTRACT_STATUSES, await db.collection(CONTRACTS_COLLECTION).aggregate([{ $match: { ...this.#contractFilter(scope), ...dateMatch("createdAt", range) } }, { $group: { _id: "$status", n: { $sum: 1 } } }]).toArray()));
  }

  contractsEndingBetween(scope: AnalyticsScope, from: Date, to: Date, limit: number): Promise<ContractEndingRow[]> {
    return this.#run(async (db) => {
      const rows = await db.collection(CONTRACTS_COLLECTION).find({ ...this.#contractFilter(scope), status: "Active", endDate: { $gte: from, $lt: to } }, { projection: { contractReference: 1, contractTitle: 1, endDate: 1, status: 1 } }).sort({ endDate: 1, _id: 1 }).limit(limit).toArray();
      return rows.map((r) => ({ contractReference: r.contractReference as string, contractTitle: r.contractTitle as string, endDate: r.endDate as Date, status: r.status as ContractStatus }));
    });
  }

  /** Milestones joined to their contract as `c` (only when the scope needs the contract). */
  #milestoneStages(scope: AnalyticsScope, match: Document = {}): Document[] {
    return [
      { $match: match },
      { $lookup: { from: CONTRACTS_COLLECTION, localField: "contractId", foreignField: "_id", as: "c", pipeline: [{ $project: { brokerId: 1, supplierId: 1, status: 1, contractReference: 1 } }] } },
      { $unwind: "$c" },
      ...(scope.kind === "all" ? [] : [{ $match: this.#contractFilter(scope, "c.") }]),
    ];
  }

  milestoneCounts(scope: AnalyticsScope, now: Date, upcomingUntil: Date): Promise<MilestoneCounts> {
    return this.#run(async (db) => {
      const [facet] = await db.collection(MILESTONES_COLLECTION).aggregate([...this.#milestoneStages(scope), { $facet: {
        status: [{ $group: { _id: "$status", n: { $sum: 1 } } }],
        overdue: [{ $match: { status: { $ne: "Completed" }, dueDate: { $lt: now } } }, { $count: "n" }],
        upcoming: [{ $match: { status: { $ne: "Completed" }, dueDate: { $gte: now, $lt: upcomingUntil } } }, { $count: "n" }],
      } }]).toArray();
      const byStatus = counts(MILESTONE_STATUSES, (facet?.status as Document[]) ?? []);
      return { total: Object.values(byStatus).reduce((a, b) => a + b, 0), byStatus, overdue: ((facet?.overdue as Document[])?.[0]?.n as number | undefined) ?? 0, upcoming: ((facet?.upcoming as Document[])?.[0]?.n as number | undefined) ?? 0 };
    });
  }

  supplierCounts(range: DateRange): Promise<SupplierCounts> {
    return this.#run(async (db) => {
      const c = counts(["Pending", "Verified", "Rejected"] as const, await db.collection(SUPPLIERS_COLLECTION).aggregate([{ $match: dateMatch("registrationDate", range) }, { $group: { _id: "$verificationStatus", n: { $sum: 1 } } }]).toArray());
      return { registered: c.Pending + c.Verified + c.Rejected, byVerification: c };
    });
  }

  supplierActivity(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<SupplierActivityRow>> {
    return this.#run(async (db) => {
      if (scope.kind === "supplier" || scope.kind === "committee") return { rows: [], truncated: false };
      const bidStages = (await this.#bidStages(db, scope, range)) ?? [];
      const cap = limit + 1;
      const [bidGroups, contractGroups, registered] = await Promise.all([
        db.collection(this.#bidCollection(scope)).aggregate([...bidStages, { $group: { _id: "$supplierId", n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }, { $limit: cap }]).toArray(),
        db.collection(CONTRACTS_COLLECTION).aggregate([{ $match: { ...this.#contractFilter(scope), ...dateMatch("createdAt", range) } }, { $group: { _id: "$supplierId", n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }, { $limit: cap }]).toArray(),
        db.collection(SUPPLIERS_COLLECTION).find(dateMatch("registrationDate", range), { projection: { _id: 1 } }).sort({ registrationDate: -1, _id: 1 }).limit(cap).toArray(),
      ]);
      const activity = new Map<string, { bids: number; contracts: number }>();
      for (const r of bidGroups) activity.set(r._id as string, { bids: r.n as number, contracts: 0 });
      for (const r of contractGroups) activity.set(r._id as string, { bids: activity.get(r._id as string)?.bids ?? 0, contracts: r.n as number });
      for (const r of registered) if (!activity.has(String(r._id))) activity.set(String(r._id), { bids: 0, contracts: 0 });
      const ids = [...activity.keys()];
      const suppliers = await db.collection(SUPPLIERS_COLLECTION).find({ _id: { $in: ids } as never }, { projection: { companyName: 1, verificationStatus: 1, registrationDate: 1 } }).toArray();
      const rows = suppliers
        .map((s) => ({ companyName: s.companyName as string, verificationStatus: s.verificationStatus as string, registeredAt: s.registrationDate as Date, bids: activity.get(String(s._id))?.bids ?? 0, contracts: activity.get(String(s._id))?.contracts ?? 0 }))
        .sort((a, b) => b.bids + b.contracts - (a.bids + a.contracts) || a.companyName.localeCompare(b.companyName));
      const result = capped(rows, limit);
      return { rows: result.rows, truncated: result.truncated || bidGroups.length > limit || contractGroups.length > limit || registered.length > limit };
    });
  }

  performanceSummary(scope: AnalyticsScope, limit: number): Promise<Rows<PerformanceRow>> {
    return this.#run(async (db) => {
      if (scope.kind === "supplier" || scope.kind === "committee") return { rows: [], truncated: false };
      const rows = await db.collection(PERFORMANCE_COLLECTION).aggregate([
        { $match: { status: "Completed", overallScore: { $type: "number" } } },
        ...(scope.kind === "all" ? [] : [
          { $lookup: { from: CONTRACTS_COLLECTION, localField: "contractId", foreignField: "_id", as: "c", pipeline: [{ $project: { brokerId: 1 } }] } },
          { $unwind: "$c" },
          { $match: this.#contractFilter(scope, "c.") },
        ]),
        { $group: { _id: "$supplierId", n: { $sum: 1 }, avg: { $avg: "$overallScore" } } },
        { $lookup: { from: SUPPLIERS_COLLECTION, localField: "_id", foreignField: "_id", as: "s", pipeline: [{ $project: { companyName: 1 } }] } },
        { $unwind: "$s" },
        { $sort: { n: -1, "s.companyName": 1, _id: 1 } },
        { $limit: limit + 1 },
      ]).toArray();
      return capped(rows.map((r) => ({ companyName: (r.s as Document).companyName as string, completedEvaluations: r.n as number, averageOverallScore: Math.round((r.avg as number) * 100) / 100 })), limit);
    });
  }

  tenderRows(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<TenderRow>> {
    return this.#run(async (db) => {
      const rows = await db.collection(TENDERS_COLLECTION).find({ ...(await this.#tenderFilter(db, scope)), ...dateMatch("createdAt", range) }, { projection: { title: 1, category: 1, status: 1, createdAt: 1, publicationDate: 1, submissionDeadline: 1, estimatedBudget: 1 } }).sort({ createdAt: -1, _id: 1 }).limit(limit + 1).toArray();
      return capped(rows.map((r) => ({ title: r.title as string, category: r.category as string, status: r.status as TenderStatus, createdAt: r.createdAt as Date, publicationDate: (r.publicationDate as Date | null | undefined) ?? null, submissionDeadline: r.submissionDeadline as Date, estimatedBudget: r.estimatedBudget as number })), limit);
    });
  }

  awardRows(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<AwardRow>> {
    return this.#run(async (db) => {
      const stages = await this.#currentAwardStages(db, scope, range);
      if (stages === null) return { rows: [], truncated: false };
      const rows = await db.collection(AWARDS_COLLECTION).aggregate([...stages, { $sort: { createdAt: -1, _id: 1 } }, { $limit: limit + 1 }]).toArray();
      return capped(rows.map((r) => ({ tenderTitle: (r.t as Document).title as string, status: r.status as AwardStatus, createdAt: r.createdAt as Date, decidedAt: r.status === "PendingApproval" ? null : (r.updatedAt as Date) })), limit);
    });
  }

  contractRows(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<ContractRow>> {
    return this.#run(async (db) => {
      const rows = await db.collection(CONTRACTS_COLLECTION).aggregate([
        { $match: { ...this.#contractFilter(scope), ...dateMatch("createdAt", range) } },
        { $sort: { createdAt: -1, _id: 1 } },
        { $limit: limit + 1 },
        { $lookup: { from: SUPPLIERS_COLLECTION, localField: "supplierId", foreignField: "_id", as: "s", pipeline: [{ $project: { companyName: 1 } }] } },
        { $project: { contractReference: 1, contractTitle: 1, status: 1, startDate: 1, endDate: 1, contractAmount: 1, supplier: { $ifNull: [{ $first: "$s.companyName" }, ""] } } },
      ]).toArray();
      return capped(rows.map((r) => ({ contractReference: r.contractReference as string, contractTitle: r.contractTitle as string, supplier: r.supplier as string, status: r.status as ContractStatus, startDate: r.startDate as Date, endDate: r.endDate as Date, contractAmount: r.contractAmount as number })), limit);
    });
  }

  milestoneRows(scope: AnalyticsScope, range: DateRange, now: Date, limit: number): Promise<Rows<MilestoneRow>> {
    return this.#run(async (db) => {
      const rows = await db.collection(MILESTONES_COLLECTION).aggregate([...this.#milestoneStages(scope, dateMatch("dueDate", range)), { $sort: { dueDate: 1, _id: 1 } }, { $limit: limit + 1 }]).toArray();
      return capped(rows.map((r) => ({
        contractReference: (r.c as Document).contractReference as string, milestoneName: r.milestoneName as string, dueDate: r.dueDate as Date, status: r.status as MilestoneStatus,
        completionDate: (r.completionDate as Date | null | undefined) ?? null, overdue: r.status !== "Completed" && (r.dueDate as Date).getTime() < now.getTime(),
      })), limit);
    });
  }
}
