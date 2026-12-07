import type { AwardStatus } from "@/entities/Award";
import type { BidStatus } from "@/entities/Bid";
import type { ContractStatus } from "@/entities/Contract";
import type { MilestoneStatus } from "@/entities/ContractMilestone";
import type { TenderStatus } from "@/entities/Tender";

/**
 * Stage 9: READ-ONLY reporting queries (no write method exists, so a report can never change a procurement record).
 *
 * Every method takes the caller's `AnalyticsScope`, which the use case derives from the STORED role and user id and which the
 * implementation applies INSIDE the query (never after loading everything). The scopes mirror the existing access rules:
 *  - all        Administrator.
 *  - broker     a Procurement Broker: tenders (and their bids, awards) with brokerId = the broker; contracts with brokerId = the broker.
 *  - committee  an Evaluation Committee member: only tenders where they hold a COUNTED assignment (Active, conflict declared as "no conflict").
 *  - supplier   a Supplier: only their own bids/contracts; tenders only while Published. `supplierId: null` = no profile = nothing.
 * Bids of a tender that is not yet Closed/Awarded are SEALED: staff scopes never see them (the same rule as BidSubmissionUseCase). A committee
 * scope never sees Withdrawn bids. No method returns a financial proposal, a score, a conflict declaration or an award authority.
 */
export type AnalyticsScope =
  | { kind: "all" }
  | { kind: "broker"; brokerId: string }
  | { kind: "committee"; evaluatorId: string }
  | { kind: "supplier"; supplierId: string | null };

/** Half-open instants [from, to). `null` = unbounded on that side. */
export interface DateRange { from: Date | null; to: Date | null }
export type Granularity = "day" | "week" | "month";
export interface SeriesPoint { bucket: string; count: number }

export type StatusCounts<S extends string> = Record<S, number>;

export interface BidSummary {
  total: number;
  byStatus: StatusCounts<BidStatus>;
  byCompliance: { Compliant: number; NonCompliant: number };
  trend: SeriesPoint[];
  /** Tenders in scope whose bids are still sealed (not Closed/Awarded): their bids are NOT in any bid figure. */
  sealedTenders: number;
}
export interface TenderBidRow { title: string; status: TenderStatus; received: number; withdrawn: number }
export interface ContractEndingRow { contractReference: string; contractTitle: string; endDate: Date; status: ContractStatus }
export interface MilestoneCounts {
  total: number;
  byStatus: StatusCounts<MilestoneStatus>;
  /** Not Completed and due before `now` (ContractMilestone.isOverdue). */
  overdue: number;
  /** Not Completed and due in [now, upcomingUntil). */
  upcoming: number;
}
export interface SupplierCounts { registered: number; byVerification: { Pending: number; Verified: number; Rejected: number } }
export interface SupplierActivityRow { companyName: string; verificationStatus: string; registeredAt: Date; bids: number; contracts: number }
export interface PerformanceRow { companyName: string; completedEvaluations: number; averageOverallScore: number | null }

export interface TenderRow { title: string; category: string; status: TenderStatus; createdAt: Date; publicationDate: Date | null; submissionDeadline: Date; estimatedBudget: number }
export interface AwardRow { tenderTitle: string; status: AwardStatus; createdAt: Date; decidedAt: Date | null }
export interface ContractRow { contractReference: string; contractTitle: string; supplier: string; status: ContractStatus; startDate: Date; endDate: Date; contractAmount: number }
export interface MilestoneRow { contractReference: string; milestoneName: string; dueDate: Date; status: MilestoneStatus; completionDate: Date | null; overdue: boolean }
/** Row listings are capped: one extra row is fetched so the caller can say "truncated" truthfully. */
export interface Rows<T> { rows: T[]; truncated: boolean }

export interface AnalyticsRepositoryInterface {
  /** Tenders by status, counted by creation date inside `range`. Each tender is counted once, in its CURRENT status. */
  tenderStatusCounts(scope: AnalyticsScope, range: DateRange): Promise<StatusCounts<TenderStatus>>;
  /** Tenders created per bucket (bucket = calendar day/week(Mon)/month in `timeZone`). Only buckets that have data are returned. */
  tenderCreatedSeries(scope: AnalyticsScope, range: DateRange, granularity: Granularity, timeZone: string): Promise<SeriesPoint[]>;
  /** Bids by submission date inside `range`, on tenders whose bids are unsealed (own bids for a supplier). */
  bidSummary(scope: AnalyticsScope, range: DateRange, granularity: Granularity, timeZone: string): Promise<BidSummary>;
  /** Bids per tender (unsealed tenders only), most bids first. Not available to a Supplier scope (competitor information). */
  bidsByTender(scope: AnalyticsScope, range: DateRange, limit: number): Promise<TenderBidRow[]>;
  /** The CURRENT award of each tender (its most recently created award) by status; `range` applies to that award's creation date. */
  awardStatusCounts(scope: AnalyticsScope, range: DateRange): Promise<StatusCounts<AwardStatus>>;
  /** Contracts by status, counted by creation date inside `range`. A Supplier scope never counts Draft contracts. */
  contractStatusCounts(scope: AnalyticsScope, range: DateRange): Promise<StatusCounts<ContractStatus>>;
  /** Active contracts whose end date is in [from, to), soonest first. */
  contractsEndingBetween(scope: AnalyticsScope, from: Date, to: Date, limit: number): Promise<ContractEndingRow[]>;
  /** Milestones of the contracts in scope, point-in-time at `now`. */
  milestoneCounts(scope: AnalyticsScope, now: Date, upcomingUntil: Date): Promise<MilestoneCounts>;
  /** Registered suppliers (registration date inside `range`). Staff only. */
  supplierCounts(range: DateRange): Promise<SupplierCounts>;
  /** Suppliers with their bids (unsealed, in scope) and contracts (in scope) inside `range`; most active first. Staff only. */
  supplierActivity(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<SupplierActivityRow>>;
  /** Completed human performance records per supplier, limited to the contracts in scope. Never available to a Supplier or Committee scope. */
  performanceSummary(scope: AnalyticsScope, limit: number): Promise<Rows<PerformanceRow>>;

  tenderRows(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<TenderRow>>;
  awardRows(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<AwardRow>>;
  contractRows(scope: AnalyticsScope, range: DateRange, limit: number): Promise<Rows<ContractRow>>;
  /** Milestones due inside `range`. */
  milestoneRows(scope: AnalyticsScope, range: DateRange, now: Date, limit: number): Promise<Rows<MilestoneRow>>;
}
