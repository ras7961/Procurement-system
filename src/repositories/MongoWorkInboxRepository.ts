import type { Db, Document } from "mongodb";
import { DatabaseOperationException } from "@/entities/exceptions";
import type { WorkInboxSnapshot, WorkItemRow } from "@/entities/WorkInbox";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { WorkInboxRepositoryInterface, WorkInboxScope } from "@/interfaces/repositories/WorkInboxRepositoryInterface";
import { AWARDS_COLLECTION } from "./MongoAwardRepository";
import { COMMITTEE_ASSIGNMENTS_COLLECTION } from "./MongoCommitteeAssignmentRepository";
import { CONTRACTS_COLLECTION, MILESTONES_COLLECTION } from "./MongoContractRepositories";
import { EVALUATIONS_COLLECTION } from "./MongoEvaluationRepository";
import { PROCUREMENT_REQUESTS_COLLECTION } from "./MongoProcurementRequestRepository";
import { SUPPLIERS_COLLECTION } from "./MongoSupplierRepository";
import { TENDERS_COLLECTION } from "./MongoTenderRepository";
import { USERS_COLLECTION } from "./MongoUserRepository";
import { describeDriverError } from "./mongoErrors";

const asDate = (value: unknown): Date => (value instanceof Date ? value : new Date(0));
const text = (value: unknown, fallback: string): string => (typeof value === "string" && value.trim() !== "" ? value : fallback);

/**
 * "Awaiting my action" per stored role. All queries are read-only and scoped to the caller; nothing from a request can widen them.
 *
 *  - Administrator: requests in Submitted/Under Review, suppliers Pending verification, awards PendingApproval, accounts Pending, and overdue
 *    milestones on active contracts (oversight). Awards are shown to the administrator as oversight; the actual approver is still decided by the
 *    award-approval-authority rules elsewhere.
 *  - Procurement Broker: own requests to review, own tenders in Draft (to finish/publish) or Closed (to award), own Draft contracts, and overdue
 *    milestones on own active contracts.
 *  - Supplier: an incomplete profile, and open (not Completed) milestones on own active contracts.
 *  - Evaluation Committee: active assignments still needing a conflict declaration, or declared conflict-free but not yet evaluated.
 */
export class MongoWorkInboxRepository implements WorkInboxRepositoryInterface {
  readonly #connection: MongoDBConnection;
  constructor(connection: MongoDBConnection) {
    this.#connection = connection;
  }

  async inbox(scope: WorkInboxScope, now: Date, itemLimit: number): Promise<WorkInboxSnapshot> {
    return this.#run(async (db) => {
      switch (scope.roleName) {
        case "Administrator": return this.#administrator(db, now, itemLimit);
        case "Procurement Broker": return this.#broker(db, scope.userId, now, itemLimit);
        case "Supplier": return this.#supplier(db, scope.userId, now, itemLimit);
        case "Evaluation Committee": return this.#committee(db, scope.userId, itemLimit);
        default: return { counts: {}, items: [] };
      }
    });
  }

  async #run<R>(operation: (db: Db) => Promise<R>): Promise<R> {
    try {
      return await operation(await this.#connection.getDatabase());
    } catch (error) {
      if (error instanceof DatabaseOperationException) throw error;
      throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
    }
  }

  async #administrator(db: Db, now: Date, limit: number): Promise<WorkInboxSnapshot> {
    const requestFilter = { status: { $in: ["Submitted", "Under Review"] } };
    const supplierFilter = { verificationStatus: "Pending" };
    const awardFilter = { status: "PendingApproval" };
    const userFilter = { status: "Pending" };
    const [requests, suppliers, awards, users, overdue] = await Promise.all([
      db.collection(PROCUREMENT_REQUESTS_COLLECTION).countDocuments(requestFilter),
      db.collection(SUPPLIERS_COLLECTION).countDocuments(supplierFilter),
      db.collection(AWARDS_COLLECTION).countDocuments(awardFilter),
      db.collection(USERS_COLLECTION).countDocuments(userFilter),
      this.#milestones(db, { "c.status": "Active" }, ["Pending", "In Progress", "Rejected"], now, "/insights/delay-risk", "delay", limit),
    ]);
    const [requestRows, supplierRows, awardRows, userRows] = await Promise.all([
      db.collection(PROCUREMENT_REQUESTS_COLLECTION).find(requestFilter, { projection: { title: 1, updatedAt: 1, createdAt: 1 } }).sort({ updatedAt: -1, _id: 1 }).limit(limit).toArray(),
      db.collection(SUPPLIERS_COLLECTION).find(supplierFilter, { projection: { companyName: 1, registrationDate: 1 } }).sort({ registrationDate: -1, _id: 1 }).limit(limit).toArray(),
      this.#awardRows(db, awardFilter, limit),
      db.collection(USERS_COLLECTION).find(userFilter, { projection: { fullName: 1, createdAt: 1 } }).sort({ createdAt: -1, _id: 1 }).limit(limit).toArray(),
    ]);
    const items: WorkItemRow[] = [
      ...requestRows.map((r) => ({ sectionHref: "/requests", href: `/requests/${String(r._id)}`, title: text(r.title, "Procurement request"), updatedAt: asDate(r.updatedAt ?? r.createdAt) })),
      ...supplierRows.map((s) => ({ sectionHref: "/suppliers", href: `/suppliers/${String(s._id)}`, title: text(s.companyName, "Supplier profile"), updatedAt: asDate(s.registrationDate) })),
      ...awardRows,
      ...userRows.map((u) => ({ sectionHref: "/users", href: "/users", title: `Approve account: ${text(u.fullName, "pending user")}`, updatedAt: asDate(u.createdAt) })),
      ...overdue.items,
    ];
    return { counts: { "/requests": requests, "/suppliers": suppliers, "/awards": awards, "/users": users, "/insights/delay-risk": overdue.count }, items };
  }

  async #broker(db: Db, brokerId: string, now: Date, limit: number): Promise<WorkInboxSnapshot> {
    const requestFilter = { brokerId, status: { $in: ["Submitted", "Under Review"] } };
    const tenderFilter = { brokerId, status: { $in: ["Draft", "Closed"] } };
    const contractFilter = { brokerId, status: "Draft" };
    const [requests, tenders, contracts, overdue] = await Promise.all([
      db.collection(PROCUREMENT_REQUESTS_COLLECTION).countDocuments(requestFilter),
      db.collection(TENDERS_COLLECTION).countDocuments(tenderFilter),
      db.collection(CONTRACTS_COLLECTION).countDocuments(contractFilter),
      this.#milestones(db, { "c.brokerId": brokerId, "c.status": "Active" }, ["Pending", "In Progress", "Rejected"], now, "/insights/delay-risk", "delay", limit),
    ]);
    const [requestRows, tenderRows, contractRows] = await Promise.all([
      db.collection(PROCUREMENT_REQUESTS_COLLECTION).find(requestFilter, { projection: { title: 1, updatedAt: 1, createdAt: 1 } }).sort({ updatedAt: -1, _id: 1 }).limit(limit).toArray(),
      db.collection(TENDERS_COLLECTION).find(tenderFilter, { projection: { title: 1, status: 1, updatedAt: 1, createdAt: 1 } }).sort({ updatedAt: -1, _id: 1 }).limit(limit).toArray(),
      db.collection(CONTRACTS_COLLECTION).find(contractFilter, { projection: { contractTitle: 1, contractReference: 1, createdAt: 1 } }).sort({ createdAt: -1, _id: 1 }).limit(limit).toArray(),
    ]);
    const items: WorkItemRow[] = [
      ...requestRows.map((r) => ({ sectionHref: "/requests", href: `/requests/${String(r._id)}`, title: text(r.title, "Procurement request"), updatedAt: asDate(r.updatedAt ?? r.createdAt) })),
      ...tenderRows.map((t) => ({ sectionHref: "/tenders", href: `/tenders/${String(t._id)}`, title: `${t.status === "Closed" ? "Award" : "Finish and publish"}: ${text(t.title, "tender")}`, updatedAt: asDate(t.updatedAt ?? t.createdAt) })),
      ...contractRows.map((c) => ({ sectionHref: "/contracts", href: `/contracts/${String(c._id)}`, title: `Activate contract ${text(c.contractReference, text(c.contractTitle, ""))}`.trim(), updatedAt: asDate(c.createdAt) })),
      ...overdue.items,
    ];
    return { counts: { "/requests": requests, "/tenders": tenders, "/contracts": contracts, "/insights/delay-risk": overdue.count }, items };
  }

  async #supplier(db: Db, userId: string, now: Date, limit: number): Promise<WorkInboxSnapshot> {
    const supplier = await db.collection(SUPPLIERS_COLLECTION).findOne({ userId }, { projection: { _id: 1 } });
    const items: WorkItemRow[] = [];
    const counts: Record<string, number> = {};
    if (supplier === null) {
      counts["/suppliers/me"] = 1;
      items.push({ sectionHref: "/suppliers/me", href: "/suppliers/me", title: "Complete your supplier profile", updatedAt: now });
      return { counts, items };
    }
    const supplierId = String(supplier._id);
    const openMilestones = await this.#milestones(db, { "c.supplierId": supplierId, "c.status": "Active" }, ["Pending", "In Progress", "Rejected"], null, "/contracts", "milestone", limit);
    counts["/contracts"] = openMilestones.count;
    items.push(...openMilestones.items);
    return { counts, items };
  }

  async #committee(db: Db, evaluatorId: string, limit: number): Promise<WorkInboxSnapshot> {
    const assignments = await db.collection(COMMITTEE_ASSIGNMENTS_COLLECTION)
      .find({ evaluatorId, status: "Active" }, { projection: { tenderId: 1, declaration: 1, assignedAt: 1 } })
      .toArray();
    if (assignments.length === 0) return { counts: {}, items: [] };
    const completed = await db.collection(EVALUATIONS_COLLECTION)
      .find({ evaluatorId, evaluationStatus: "Completed" }, { projection: { tenderId: 1 } })
      .toArray();
    const completedTenders = new Set(completed.map((e) => String(e.tenderId)));
    const awaiting = assignments.filter((a) => {
      const declaration = a.declaration as { hasConflict?: boolean; declaredAt?: Date } | null;
      if (declaration === null || declaration === undefined) return true; // must declare
      if (declaration.hasConflict === true) return false; // excluded from the evaluation
      return !completedTenders.has(String(a.tenderId));
    });
    if (awaiting.length === 0) return { counts: {}, items: [] };
    const tenderIds = [...new Set(awaiting.map((a) => String(a.tenderId)))];
    const tenders = await db.collection(TENDERS_COLLECTION).find({ _id: { $in: tenderIds } as never }, { projection: { title: 1 } }).toArray();
    const titleById = new Map(tenders.map((t) => [String(t._id), text(t.title, "assigned tender")]));
    const items: WorkItemRow[] = awaiting.slice(0, limit).map((a) => {
      const declared = (a.declaration as { declaredAt?: Date } | null) ?? null;
      const needsDeclaration = declared === null;
      return {
        sectionHref: "/committee",
        href: `/committee/${String(a.tenderId)}`,
        title: `${needsDeclaration ? "Declare conflict of interest" : "Complete your evaluation"}: ${titleById.get(String(a.tenderId)) ?? "assigned tender"}`,
        updatedAt: asDate(declared?.declaredAt ?? a.assignedAt),
      };
    });
    return { counts: { "/committee": awaiting.length }, items };
  }

  async #awardRows(db: Db, match: Document, limit: number): Promise<WorkItemRow[]> {
    const rows = await db.collection(AWARDS_COLLECTION).aggregate([
      { $match: match },
      { $sort: { createdAt: -1, _id: 1 } },
      { $limit: limit },
      { $lookup: { from: TENDERS_COLLECTION, localField: "tenderId", foreignField: "_id", as: "t", pipeline: [{ $project: { title: 1 } }] } },
      { $unwind: { path: "$t", preserveNullAndEmptyArrays: true } },
    ]).toArray();
    return rows.map((r) => ({ sectionHref: "/awards", href: `/awards/${String(r._id)}`, title: `Award approval: ${text((r.t as Document | undefined)?.title, "tender")}`, updatedAt: asDate(r.createdAt) }));
  }

  /** Milestones joined to their contract; `contractMatch` filters on the contract as `c.`. Overdue = not Completed and due before `now`. */
  async #milestones(
    db: Db,
    contractMatch: Document,
    statuses: readonly string[],
    dueBefore: Date | null,
    sectionHref: string,
    titleKind: "delay" | "milestone",
    limit: number,
  ): Promise<{ count: number; items: WorkItemRow[] }> {
    const match: Document = { status: { $in: statuses } };
    if (dueBefore !== null) match.dueDate = { $lt: dueBefore };
    const [facet] = await db.collection(MILESTONES_COLLECTION).aggregate([
      { $match: match },
      { $lookup: { from: CONTRACTS_COLLECTION, localField: "contractId", foreignField: "_id", as: "c", pipeline: [{ $project: { status: 1, brokerId: 1, supplierId: 1, contractReference: 1, contractTitle: 1 } }] } },
      { $unwind: "$c" },
      { $match: contractMatch },
      { $sort: { dueDate: 1, _id: 1 } },
      { $facet: { count: [{ $count: "n" }], items: [{ $limit: limit }] } },
    ]).toArray();
    const count = ((facet?.count as Document[] | undefined)?.[0]?.n as number | undefined) ?? 0;
    const items = ((facet?.items as Document[] | undefined) ?? []).map((m) => {
      const contract = (m.c as Document);
      const reference = text(contract.contractReference, text(contract.contractTitle, "contract"));
      return {
        sectionHref,
        href: titleKind === "delay" ? "/insights/delay-risk" : `/contracts/${String(m.contractId)}`,
        title: `${titleKind === "delay" ? "Overdue milestone" : "Deliver milestone"}: ${text(m.milestoneName, "milestone")} (${reference})`,
        updatedAt: asDate(m.dueDate),
      };
    });
    return { count, items };
  }
}
