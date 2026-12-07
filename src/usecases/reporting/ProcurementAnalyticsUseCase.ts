import { ReportNotFoundException, UnauthorizedAccessException } from "@/entities/exceptions";
import type { Permission } from "@/entities/RolePermissionMatrix";
import type { AnalyticsRepositoryInterface, AnalyticsScope, SeriesPoint } from "@/interfaces/repositories/AnalyticsRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { toCsv, type CsvColumn } from "./csv";
import { CONTRACT_ENDING_SOON_DAYS, METRIC_DEFINITIONS, REPORT_DEFINITIONS, REPORT_ROW_LIMIT, TENDER_STATUS_ORDER, TOP_LIST_SIZE, UPCOMING_MILESTONE_DAYS, type ReportDefinition, type ReportId, type SectionKey } from "./reportDefinitions";
import { bucketKeysBetween, resolvePeriod, type ResolvedPeriod } from "./ReportingPeriod";

const DAY_MS = 86_400_000;

export interface PeriodInput { from?: unknown; to?: unknown; timeZone?: unknown }
export type Cell = string | number | boolean | null;
export interface DashboardCard { key: string; label: string; value: number; basis: "period" | "current" }
export interface Labelled { label: string; count: number }
export interface DashboardDto {
  generatedAt: string;
  period: { from: string | null; to: string | null; timeZone: string; granularity: string };
  viewer: { role: string; scope: string };
  sections: SectionKey[];
  cards: DashboardCard[];
  tenders?: { status: Labelled[]; activity: SeriesPoint[] };
  bids?: { total: number; status: Labelled[]; compliance: Labelled[]; trend: SeriesPoint[]; sealedTenders: number; byTender?: { title: string; received: number; withdrawn: number }[] };
  awards?: { status: Labelled[] };
  contracts?: { status: Labelled[]; endingSoon: { contractReference: string; contractTitle: string; endDate: string }[] };
  milestones?: { status: Labelled[]; overdue: number; upcoming: number };
  suppliers?: { registered: number; verification: Labelled[]; activity: { companyName: string; bids: number; contracts: number }[] };
  performance?: { companyName: string; completedEvaluations: number; averageOverallScore: number | null }[];
  definitions: { key: string; text: string }[];
  notes: string[];
}
export interface ReportDto {
  reportId: ReportId;
  title: string;
  description: string;
  generatedAt: string;
  period: DashboardDto["period"] & { meaning: string };
  viewer: DashboardDto["viewer"];
  summary: { label: string; value: Cell }[];
  columns: { key: string; header: string }[];
  rows: Record<string, Cell>[];
  truncated: boolean;
  rowLimit: number;
  notes: string[];
}

interface Caller { userId: string; roleName: string; scope: AnalyticsScope; scopeLabel: string; sections: Set<SectionKey> }

const iso = (d: Date | null) => (d === null ? null : d.toISOString());
const labelled = <K extends string>(counts: Record<K, number>, order: readonly K[]): Labelled[] => order.map((k) => ({ label: k, count: counts[k] ?? 0 }));
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

/**
 * Stage 9: dashboard, reports and CSV export. READ ONLY: it depends on AnalyticsRepositoryInterface (no write method), never on a
 * procurement use case, so it cannot change a tender, bid, evaluation, award or contract.
 *
 * Authorization (no new role or permission): the caller's STORED role and permissions are read on every call. A section is shown only when the
 * role holds the existing read permission of that area (tender:read, bid:read / bid:submit, evaluation:read, contract:read, supplier:read),
 * and the query is restricted to the same scope the owning module uses (see AnalyticsScope). Anything else is simply not part of the response:
 * a report the role may not run answers "not found", like a report that does not exist. `report:read` is not used (the approved matrix gives
 * it to the Administrator and the Committee but not to the Broker, who must still see their own scope: policy decision recorded in the README).
 */
export class ProcurementAnalyticsUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly analytics: AnalyticsRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async getDashboard(input: PeriodInput & { actingUserId: unknown }): Promise<DashboardDto> {
    const caller = await this.#caller(input.actingUserId);
    const now = this.clock();
    const period = resolvePeriod(input, now);
    const { scope, sections } = caller;
    const { range, granularity, timeZone } = period;
    const has = (s: SectionKey) => sections.has(s);
    const none = Promise.resolve(null);
    const upcomingUntil = new Date(now.getTime() + UPCOMING_MILESTONE_DAYS * DAY_MS);
    const endingUntil = new Date(now.getTime() + CONTRACT_ENDING_SOON_DAYS * DAY_MS);
    const noRange = { from: null, to: null };

    const [tenderCounts, tenderSeries, bids, byTender, awardsPeriod, awardsNow, contractsPeriod, contractsNow, ending, milestones, supplierCounts, supplierActivity, performance] = await Promise.all([
      has("tenders") ? this.analytics.tenderStatusCounts(scope, range) : none,
      has("tenders") ? this.analytics.tenderCreatedSeries(scope, range, granularity, timeZone) : none,
      has("bids") ? this.analytics.bidSummary(scope, range, granularity, timeZone) : none,
      has("bids") && scope.kind !== "supplier" ? this.analytics.bidsByTender(scope, range, TOP_LIST_SIZE) : none,
      has("awards") ? this.analytics.awardStatusCounts(scope, range) : none,
      has("awards") ? this.analytics.awardStatusCounts(scope, noRange) : none,
      has("contracts") ? this.analytics.contractStatusCounts(scope, range) : none,
      has("contracts") ? this.analytics.contractStatusCounts(scope, noRange) : none,
      has("contracts") ? this.analytics.contractsEndingBetween(scope, now, endingUntil, TOP_LIST_SIZE) : none,
      has("contracts") ? this.analytics.milestoneCounts(scope, now, upcomingUntil) : none,
      has("suppliers") ? this.analytics.supplierCounts(range) : none,
      has("suppliers") ? this.analytics.supplierActivity(scope, range, TOP_LIST_SIZE) : none,
      has("performance") ? this.analytics.performanceSummary(scope, TOP_LIST_SIZE) : none,
    ]);

    const cards: DashboardCard[] = [];
    const card = (key: string, label: string, value: number, basis: "period" | "current") => cards.push({ key, label, value, basis });
    const dto: DashboardDto = {
      generatedAt: now.toISOString(),
      period: { from: period.fromDate, to: period.toDate, timeZone, granularity },
      viewer: { role: caller.roleName, scope: caller.scopeLabel },
      sections: [...sections],
      cards,
      definitions: [],
      notes: [],
    };
    if (tenderCounts !== null && tenderSeries !== null) {
      card("totalTenders", "Total tenders", sum(tenderCounts), "period");
      for (const status of TENDER_STATUS_ORDER) {
        if (caller.roleName === "Supplier" && status !== "Published") continue; // a Supplier may only see Published tenders
        card(`${status.toLowerCase()}Tenders`, `${status} tenders`, tenderCounts[status], "period");
      }
      dto.tenders = { status: labelled(tenderCounts, TENDER_STATUS_ORDER).filter((s) => caller.roleName !== "Supplier" || s.label === "Published"), activity: fill(tenderSeries, period) };
    }
    if (bids !== null) {
      card("totalBids", caller.roleName === "Supplier" ? "My bids" : "Total bids received", bids.total, "period");
      dto.bids = {
        total: bids.total,
        status: labelled(bids.byStatus, ["Submitted", "Under Evaluation", "Accepted", "Rejected", "Withdrawn"] as const).filter((s) => caller.scope.kind !== "committee" || s.label !== "Withdrawn"),
        compliance: [{ label: "Compliant", count: bids.byCompliance.Compliant }, { label: "NonCompliant", count: bids.byCompliance.NonCompliant }],
        trend: fill(bids.trend, period),
        sealedTenders: bids.sealedTenders,
        ...(byTender === null ? {} : { byTender: byTender.map((r) => ({ title: r.title, received: r.received, withdrawn: r.withdrawn })) }),
      };
      if (bids.sealedTenders > 0 && caller.scope.kind !== "supplier") dto.notes.push(`${bids.sealedTenders} tender(s) are still open: their bids are sealed and are not counted.`);
    }
    if (awardsPeriod !== null && awardsNow !== null) {
      card("pendingAwardApprovals", "Pending award approvals", awardsNow.PendingApproval, "current");
      dto.awards = { status: labelled(awardsPeriod, ["PendingApproval", "Approved", "Rejected", "ReturnedForReevaluation"] as const) };
    }
    if (contractsPeriod !== null && contractsNow !== null && milestones !== null && ending !== null) {
      card("activeContracts", "Active contracts", contractsNow.Active, "current");
      card("completedContracts", "Completed contracts", contractsNow.Completed, "current");
      card("suspendedContracts", "Suspended contracts", contractsNow.Suspended, "current");
      card("terminatedContracts", "Terminated contracts", contractsNow.Terminated, "current");
      card("upcomingMilestones", "Upcoming milestones", milestones.upcoming, "current");
      card("overdueMilestones", "Overdue milestones", milestones.overdue, "current");
      dto.contracts = { status: labelled(contractsPeriod, ["Draft", "Active", "Completed", "Suspended", "Terminated"] as const).filter((s) => caller.roleName !== "Supplier" || s.label !== "Draft"), endingSoon: ending.map((r) => ({ contractReference: r.contractReference, contractTitle: r.contractTitle, endDate: r.endDate.toISOString() })) };
      dto.milestones = { status: labelled(milestones.byStatus, ["Pending", "In Progress", "Completed", "Rejected"] as const), overdue: milestones.overdue, upcoming: milestones.upcoming };
    }
    if (supplierCounts !== null && supplierActivity !== null) {
      dto.suppliers = {
        registered: supplierCounts.registered,
        verification: [{ label: "Pending", count: supplierCounts.byVerification.Pending }, { label: "Verified", count: supplierCounts.byVerification.Verified }, { label: "Rejected", count: supplierCounts.byVerification.Rejected }],
        activity: supplierActivity.rows.map((r) => ({ companyName: r.companyName, bids: r.bids, contracts: r.contracts })),
      };
    }
    if (performance !== null) dto.performance = performance.rows;
    const keys = new Set<string>(cards.map((c) => c.key));
    if (dto.tenders) { keys.add("tenderActivity"); }
    if (dto.bids) { keys.add("bidTrend"); if (dto.bids.byTender) keys.add("bidParticipation"); }
    if (dto.awards) keys.add("awardStatus");
    if (dto.contracts) { keys.add("contractStatus"); keys.add("milestoneStatus"); keys.add("contractsEndingSoon"); }
    if (dto.suppliers) { keys.add("suppliersRegistered"); keys.add("supplierActivity"); }
    if (dto.performance) keys.add("supplierPerformance");
    dto.definitions = [...keys].filter((k) => METRIC_DEFINITIONS[k] !== undefined).map((key) => ({ key, text: METRIC_DEFINITIONS[key]! }));
    return dto;
  }

  /** The reports this caller may run (the others are not listed). */
  async listReports(input: { actingUserId: unknown }): Promise<{ reports: { reportId: ReportId; title: string; description: string; periodMeaning: string }[] }> {
    const caller = await this.#caller(input.actingUserId);
    return { reports: REPORT_DEFINITIONS.filter((d) => this.#may(caller, d)).map(({ reportId, title, description, periodMeaning }) => ({ reportId, title, description, periodMeaning })) };
  }

  async getReport(input: PeriodInput & { actingUserId: unknown; reportId: unknown }): Promise<ReportDto> {
    return (await this.#build(input)).dto;
  }

  /** The CSV is rendered from exactly the same ReportDto that the screen shows, so what is exported is what was authorized and shown. */
  async exportReportCsv(input: PeriodInput & { actingUserId: unknown; reportId: unknown }): Promise<{ filename: string; csv: string }> {
    const { dto, period } = await this.#build(input);
    const columns: CsvColumn<Record<string, Cell>>[] = dto.columns.map((c) => ({ header: c.header, value: (row) => row[c.key] }));
    const preamble = [
      dto.title,
      `Period: ${period.fromDate ?? "beginning"} to ${period.toDate ?? "today"} (${period.timeZone}); ${dto.period.meaning}`,
      `Generated: ${dto.generatedAt}`,
      ...(dto.truncated ? [`Only the first ${dto.rowLimit} rows are included.`] : []),
    ];
    const stamp = dto.generatedAt.slice(0, 10);
    return { filename: `${dto.reportId}-${stamp}.csv`, csv: toCsv(columns, dto.rows, preamble) };
  }

  // ───────────── internals ─────────────
  #may(caller: Caller, d: ReportDefinition): boolean {
    return caller.sections.has(d.section) && !(d.notForSuppliers && caller.scope.kind === "supplier");
  }

  async #build(input: PeriodInput & { actingUserId: unknown; reportId: unknown }): Promise<{ dto: ReportDto; period: ResolvedPeriod }> {
    const caller = await this.#caller(input.actingUserId);
    const definition = REPORT_DEFINITIONS.find((d) => d.reportId === input.reportId);
    if (definition === undefined || !this.#may(caller, definition)) throw new ReportNotFoundException();
    const now = this.clock();
    const period = resolvePeriod(input, now);
    const { range, granularity, timeZone } = period;
    const { scope } = caller;
    const limit = REPORT_ROW_LIMIT;
    const notes: string[] = [];
    let summary: { label: string; value: Cell }[] = [];
    let columns: { key: string; header: string }[] = [];
    let rows: Record<string, Cell>[] = [];
    let truncated = false;
    const cols = (...pairs: [string, string][]) => pairs.map(([key, header]) => ({ key, header }));

    switch (definition.reportId) {
      case "tender-summary": {
        const [counts, data] = await Promise.all([this.analytics.tenderStatusCounts(scope, range), this.analytics.tenderRows(scope, range, limit)]);
        summary = [{ label: "Tenders", value: sum(counts) }, ...TENDER_STATUS_ORDER.filter((s) => caller.roleName !== "Supplier" || s === "Published").map((s) => ({ label: s, value: counts[s] }))];
        columns = cols(["title", "Title"], ["category", "Category"], ["status", "Status"], ["createdAt", "Created"], ["publicationDate", "Published"], ["submissionDeadline", "Submission deadline"], ["estimatedBudget", "Estimated budget"]);
        rows = data.rows.map((r) => ({ title: r.title, category: r.category, status: r.status, createdAt: iso(r.createdAt), publicationDate: iso(r.publicationDate), submissionDeadline: iso(r.submissionDeadline), estimatedBudget: r.estimatedBudget }));
        truncated = data.truncated;
        break;
      }
      case "tender-participation": {
        const [bids, data] = await Promise.all([this.analytics.bidSummary(scope, range, granularity, timeZone), this.analytics.bidsByTender(scope, range, limit + 1)]);
        truncated = data.length > limit;
        summary = [{ label: "Bids received", value: bids.total }, { label: "Tenders with bids", value: Math.min(data.length, limit) }, { label: "Tenders still sealed", value: bids.sealedTenders }];
        columns = cols(["title", "Tender"], ["status", "Tender status"], ["received", "Bids received"], ["withdrawn", "Of which withdrawn"]);
        rows = data.slice(0, limit).map((r) => ({ title: r.title, status: r.status, received: r.received, withdrawn: r.withdrawn }));
        notes.push("Tenders that are still open are sealed and are not listed.");
        break;
      }
      case "bid-statistics": {
        const bids = await this.analytics.bidSummary(scope, range, granularity, timeZone);
        summary = [{ label: "Bids received", value: bids.total }, { label: "Tenders still sealed", value: bids.sealedTenders }];
        columns = cols(["measure", "Measure"], ["category", "Category"], ["count", "Bids"]);
        rows = [
          ...(["Submitted", "Under Evaluation", "Accepted", "Rejected", "Withdrawn"] as const).filter((s) => scope.kind !== "committee" || s !== "Withdrawn").map((s) => ({ measure: "Status", category: s as string, count: bids.byStatus[s] })),
          { measure: "Compliance", category: "Compliant", count: bids.byCompliance.Compliant },
          { measure: "Compliance", category: "NonCompliant", count: bids.byCompliance.NonCompliant },
          ...fill(bids.trend, period).map((p) => ({ measure: `Submitted per ${granularity}`, category: p.bucket, count: p.count })),
        ];
        notes.push("Counts only: proposals and prices are never part of this report.");
        break;
      }
      case "award-summary": {
        const [counts, data] = await Promise.all([this.analytics.awardStatusCounts(scope, range), this.analytics.awardRows(scope, range, limit)]);
        summary = [{ label: "Tenders with an award", value: sum(counts) }, ...labelled(counts, ["PendingApproval", "Approved", "Rejected", "ReturnedForReevaluation"] as const).map((l) => ({ label: l.label, value: l.count }))];
        columns = cols(["tender", "Tender"], ["status", "Award status"], ["createdAt", "Award created"], ["decidedAt", "Last updated"]);
        rows = data.rows.map((r) => ({ tender: r.tenderTitle, status: r.status, createdAt: iso(r.createdAt), decidedAt: iso(r.decidedAt) }));
        truncated = data.truncated;
        notes.push("Each tender is listed once, with its current award.");
        break;
      }
      case "contract-summary": {
        const [counts, data] = await Promise.all([this.analytics.contractStatusCounts(scope, range), this.analytics.contractRows(scope, range, limit)]);
        summary = [{ label: "Contracts", value: sum(counts) }, ...labelled(counts, ["Draft", "Active", "Completed", "Suspended", "Terminated"] as const).filter((l) => caller.roleName !== "Supplier" || l.label !== "Draft").map((l) => ({ label: l.label, value: l.count }))];
        columns = cols(["reference", "Reference"], ["title", "Title"], ["supplier", "Supplier"], ["status", "Status"], ["startDate", "Start"], ["endDate", "End"], ["amount", "Amount"]);
        rows = data.rows.map((r) => ({ reference: r.contractReference, title: r.contractTitle, supplier: r.supplier, status: r.status, startDate: iso(r.startDate), endDate: iso(r.endDate), amount: r.contractAmount }));
        truncated = data.truncated;
        break;
      }
      case "milestone-status": {
        const [counts, data] = await Promise.all([this.analytics.milestoneCounts(scope, now, new Date(now.getTime() + UPCOMING_MILESTONE_DAYS * DAY_MS)), this.analytics.milestoneRows(scope, range, now, limit)]);
        summary = [{ label: "Milestones (all time)", value: counts.total }, { label: "Overdue now", value: counts.overdue }, { label: `Upcoming (${UPCOMING_MILESTONE_DAYS} days)`, value: counts.upcoming }, ...labelled(counts.byStatus, ["Pending", "In Progress", "Completed", "Rejected"] as const).map((l) => ({ label: l.label, value: l.count }))];
        columns = cols(["contract", "Contract"], ["milestone", "Milestone"], ["dueDate", "Due"], ["status", "Status"], ["completionDate", "Completed"], ["overdue", "Overdue"]);
        rows = data.rows.map((r) => ({ contract: r.contractReference, milestone: r.milestoneName, dueDate: iso(r.dueDate), status: r.status, completionDate: iso(r.completionDate), overdue: r.overdue }));
        truncated = data.truncated;
        notes.push("The summary figures are at this moment; the rows are the milestones due inside the period.");
        break;
      }
      case "supplier-activity": {
        const [counts, data] = await Promise.all([this.analytics.supplierCounts(range), this.analytics.supplierActivity(scope, range, limit)]);
        summary = [{ label: "Suppliers registered in the period", value: counts.registered }, { label: "Verified", value: counts.byVerification.Verified }, { label: "Pending", value: counts.byVerification.Pending }, { label: "Rejected", value: counts.byVerification.Rejected }];
        columns = cols(["company", "Supplier"], ["verification", "Verification"], ["registered", "Registered"], ["bids", "Bids"], ["contracts", "Contracts"]);
        rows = data.rows.map((r) => ({ company: r.companyName, verification: r.verificationStatus, registered: iso(r.registeredAt), bids: r.bids, contracts: r.contracts }));
        truncated = data.truncated;
        break;
      }
      case "tender-timelines": {
        const data = await this.analytics.tenderRows(scope, range, limit);
        const days = (a: Date, b: Date) => Math.round(((b.getTime() - a.getTime()) / DAY_MS) * 10) / 10;
        const published = data.rows.filter((r) => r.publicationDate !== null);
        const toPublish = published.map((r) => days(r.createdAt, r.publicationDate as Date));
        const window = published.map((r) => days(r.publicationDate as Date, r.submissionDeadline));
        const avg = (v: number[]) => (v.length === 0 ? null : Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10);
        summary = [{ label: "Tenders", value: data.rows.length }, { label: "Published tenders", value: published.length }, { label: "Average days created to published", value: avg(toPublish) }, { label: "Average bidding window (days)", value: avg(window) }];
        columns = cols(["title", "Title"], ["status", "Status"], ["createdAt", "Created"], ["publicationDate", "Published"], ["submissionDeadline", "Submission deadline"], ["daysToPublish", "Days to publish"], ["windowDays", "Bidding window (days)"]);
        rows = data.rows.map((r) => ({ title: r.title, status: r.status, createdAt: iso(r.createdAt), publicationDate: iso(r.publicationDate), submissionDeadline: iso(r.submissionDeadline), daysToPublish: r.publicationDate === null ? null : days(r.createdAt, r.publicationDate), windowDays: r.publicationDate === null ? null : days(r.publicationDate, r.submissionDeadline) }));
        truncated = data.truncated;
        notes.push("Computed only from recorded dates. Unpublished tenders have no publication or window figures. Averages are plain means, not targets.");
        break;
      }
      case "tender-competition": {
        const [bids, data] = await Promise.all([this.analytics.bidSummary(scope, range, granularity, timeZone), this.analytics.bidsByTender(scope, range, limit + 1)]);
        truncated = data.length > limit;
        const listed = data.slice(0, limit).map((r) => ({ ...r, active: r.received - r.withdrawn }));
        const single = listed.filter((r) => r.active === 1).length;
        const none = listed.filter((r) => r.active <= 0).length;
        const mean = listed.length === 0 ? null : Math.round((listed.reduce((a, r) => a + r.active, 0) / listed.length) * 10) / 10;
        summary = [{ label: "Tenders with bids", value: listed.length }, { label: "Average active bids per tender", value: mean }, { label: "Single-bid tenders (indicator)", value: single }, { label: "Tenders where every bid was withdrawn", value: none }, { label: "Tenders still sealed", value: bids.sealedTenders }];
        columns = cols(["title", "Tender"], ["status", "Tender status"], ["received", "Bids received"], ["withdrawn", "Withdrawn"], ["active", "Active bids"], ["indicator", "Competition indicator"]);
        rows = listed.map((r) => ({ title: r.title, status: r.status, received: r.received, withdrawn: r.withdrawn, active: r.active, indicator: r.active <= 0 ? "No active bid" : r.active === 1 ? "Single bid" : "" }));
        notes.push("A single bid is a competition indicator, not proof of a problem. Open tenders are sealed and not listed.");
        break;
      }
      case "contract-delivery": {
        const [counts, ms, contracts] = await Promise.all([this.analytics.milestoneCounts(scope, now, new Date(now.getTime() + UPCOMING_MILESTONE_DAYS * DAY_MS)), this.analytics.milestoneRows(scope, range, now, limit), this.analytics.contractRows(scope, range, limit)]);
        const buckets = new Map<string, { due: number; onTime: number; late: number; overdue: number }>();
        for (const m of ms.rows) {
          const key = m.dueDate.toISOString().slice(0, 7);
          const b = buckets.get(key) ?? { due: 0, onTime: 0, late: 0, overdue: 0 };
          b.due += 1;
          if (m.completionDate !== null) { if (m.completionDate.getTime() <= m.dueDate.getTime()) b.onTime += 1; else b.late += 1; }
          else if (m.overdue) b.overdue += 1;
          buckets.set(key, b);
        }
        const pastEnd = contracts.rows.filter((c) => c.status !== "Completed" && c.status !== "Terminated" && c.endDate.getTime() < now.getTime()).length;
        const finished = [...buckets.values()].reduce((a, b) => a + b.onTime + b.late, 0);
        const late = [...buckets.values()].reduce((a, b) => a + b.late, 0);
        summary = [{ label: "Milestones due in the period", value: ms.rows.length }, { label: "Completed late", value: late }, { label: "Share of completed milestones that were late (%)", value: finished === 0 ? null : Math.round((late / finished) * 1000) / 10 }, { label: "Overdue now (indicator)", value: counts.overdue }, { label: "Contracts past end date, not Completed (indicator)", value: pastEnd }, { label: "Completed contracts", value: contracts.rows.filter((c) => c.status === "Completed").length }];
        columns = cols(["month", "Month due (UTC)"], ["due", "Milestones due"], ["onTime", "Completed on time"], ["late", "Completed late"], ["overdue", "Overdue now"]);
        rows = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, b]) => ({ month, due: b.due, onTime: b.onTime, late: b.late, overdue: b.overdue }));
        truncated = ms.truncated || contracts.truncated;
        notes.push("Late means completed after the due date. Overdue and past-end-date figures are indicators from recorded dates; they do not predict future delays.");
        break;
      }
      case "supplier-performance": {
        const data = await this.analytics.performanceSummary(scope, limit);
        summary = [{ label: "Suppliers with completed evaluations", value: data.rows.length }];
        columns = cols(["company", "Supplier"], ["evaluations", "Completed evaluations"], ["average", "Average overall score"]);
        rows = data.rows.map((r) => ({ company: r.companyName, evaluations: r.completedEvaluations, average: r.averageOverallScore }));
        truncated = data.truncated;
        notes.push("Plain averages of human evaluations. No ranking or recommendation is produced.");
        break;
      }
    }
    if (rows.length === 0) notes.push("No data for this period and scope.");
    const dto: ReportDto = {
      reportId: definition.reportId, title: definition.title, description: definition.description, generatedAt: now.toISOString(),
      period: { from: period.fromDate, to: period.toDate, timeZone, granularity, meaning: definition.periodMeaning },
      viewer: { role: caller.roleName, scope: caller.scopeLabel }, summary, columns, rows, truncated, rowLimit: limit, notes,
    };
    return { dto, period };
  }

  /** Reads the STORED role and permissions on every call and builds the scope. Fails closed. */
  async #caller(actingUserId: unknown): Promise<Caller> {
    if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
    let identity: { userId: string; roleName: string } | null = null;
    const holds = async (permission: Permission): Promise<boolean> => {
      try {
        const granted = await this.authorization.execute({ userId: actingUserId, permission });
        identity = { userId: granted.user.userId, roleName: granted.user.roleName };
        return true;
      } catch (error) {
        if (error instanceof UnauthorizedAccessException) return false; // only "not allowed" moves on; every other failure stops the request
        throw error;
      }
    };
    const reportRead = await holds("report:read");
    const [tenderRead, bidRead, bidSubmit, evaluationRead, contractRead, supplierRead] = [await holds("tender:read"), await holds("bid:read"), await holds("bid:submit"), await holds("evaluation:read"), await holds("contract:read"), await holds("supplier:read")];
    const who = identity as { userId: string; roleName: string } | null;
    if (who === null) throw new UnauthorizedAccessException();
    const sections = new Set<SectionKey>();
    let scope: AnalyticsScope;
    let scopeLabel: string;
    switch (who.roleName) {
      case "Administrator":
        scope = { kind: "all" }; scopeLabel = "all procurement records";
        break;
      case "Procurement Broker":
        scope = { kind: "broker", brokerId: who.userId }; scopeLabel = "your own tenders and contracts";
        break;
      case "Evaluation Committee":
        scope = { kind: "committee", evaluatorId: who.userId }; scopeLabel = "tenders where you are an assigned, conflict-free evaluator";
        break;
      case "Supplier":
        scope = { kind: "supplier", supplierId: (await this.suppliers.findByUserId(who.userId))?.supplierId ?? null }; scopeLabel = "your own bids and contracts";
        break;
      default:
        throw new UnauthorizedAccessException(); // an unknown/custom role has no defined reporting scope: fail closed
    }
    // report:read gates the roles the matrix grants it to (Administrator "yes", Evaluation Committee "restricted"): a stored role that lost it gets no reports.
    // The Broker's and the Supplier's own-scope reporting is derived from the read permissions they already hold (matrix unchanged; see README, Stage 9.1).
    if ((scope.kind === "all" || scope.kind === "committee") && !reportRead) throw new UnauthorizedAccessException();
    const staff = scope.kind === "all" || scope.kind === "broker";
    if (tenderRead) sections.add("tenders");
    if (scope.kind === "supplier" ? bidSubmit : bidRead) sections.add("bids");
    if (evaluationRead && scope.kind !== "supplier") sections.add("awards");
    if (contractRead && scope.kind !== "committee") sections.add("contracts");
    if (supplierRead && staff) sections.add("suppliers");
    if (contractRead && staff) sections.add("performance");
    if (sections.size === 0) throw new UnauthorizedAccessException();
    return { userId: who.userId, roleName: who.roleName, scope, scopeLabel, sections };
  }
}

/** Adds the empty buckets of a bounded period so charts show quiet days as zero. All-time series are returned as they are, in order. */
function fill(series: SeriesPoint[], period: ResolvedPeriod): SeriesPoint[] {
  const sorted = [...series].sort((a, b) => a.bucket.localeCompare(b.bucket));
  if (period.range.from === null || period.range.to === null) return sorted;
  const byKey = new Map(sorted.map((p) => [p.bucket, p.count]));
  return bucketKeysBetween(period.range.from, period.range.to, period.granularity, period.timeZone).map((bucket) => ({ bucket, count: byKey.get(bucket) ?? 0 }));
}
