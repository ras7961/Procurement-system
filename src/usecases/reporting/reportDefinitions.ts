import type { TenderStatus } from "@/entities/Tender";

/** Sections of the dashboard. A role sees a section only when it holds the existing read permission for it (see ProcurementAnalyticsUseCase). */
export type SectionKey = "tenders" | "bids" | "awards" | "contracts" | "suppliers" | "performance";

export const UPCOMING_MILESTONE_DAYS = 30;
export const CONTRACT_ENDING_SOON_DAYS = 60;
export const REPORT_ROW_LIMIT = 5000;
export const TOP_LIST_SIZE = 10;
export const TENDER_STATUS_ORDER: readonly TenderStatus[] = ["Draft", "Published", "Closed", "Awarded", "Cancelled"];

/** The documented definition of every displayed metric. The dashboard sends these with the numbers so the screen can show them. */
export const METRIC_DEFINITIONS: Readonly<Record<string, string>> = {
  totalTenders: "Tenders you may see that were created inside the period, each counted once in its current status.",
  draftTenders: "Tenders created in the period whose status is Draft.",
  publishedTenders: "Tenders created in the period whose status is Published (open for bids or past the deadline but not yet closed).",
  closedTenders: "Tenders created in the period whose status is Closed.",
  cancelledTenders: "Tenders created in the period whose status is Cancelled.",
  awardedTenders: "Tenders created in the period whose status is Awarded (the tender status; an approved award moves the tender to Awarded).",
  totalBids: "Bids submitted inside the period on tenders that are Closed or Awarded, withdrawn bids included. Bids on tenders that are still open are sealed and are NOT counted. A Supplier sees only its own bids.",
  activeContracts: "Contracts whose status is Active right now. Not limited by the period.",
  completedContracts: "Contracts whose status is Completed right now. Not limited by the period.",
  suspendedContracts: "Contracts whose status is Suspended right now. Not limited by the period.",
  terminatedContracts: "Contracts whose status is Terminated right now. Not limited by the period.",
  pendingAwardApprovals: "Tenders whose CURRENT award (the most recently created award of the tender) is PendingApproval right now. A tender with a replaced or returned award is counted once. Not limited by the period.",
  upcomingMilestones: `Milestones that are not Completed and are due from now up to ${UPCOMING_MILESTONE_DAYS} days ahead. Not limited by the period.`,
  overdueMilestones: "Milestones that are not Completed and whose due date is before now (the existing ContractMilestone overdue rule). Not limited by the period.",
  tenderActivity: "Tenders created per day, week (Monday start) or month, in the selected time zone.",
  bidTrend: "Bids submitted per day, week (Monday start) or month, in the selected time zone, on unsealed tenders.",
  bidParticipation: "Bids received per tender, for Closed or Awarded tenders only.",
  awardStatus: "The current award of each tender, by status, for awards created inside the period.",
  contractStatus: "Contracts created inside the period, by current status.",
  milestoneStatus: "Milestones of the contracts you may see, by status, at this moment. Overdue is derived: not Completed and past due.",
  contractsEndingSoon: `Active contracts whose end date falls within the next ${CONTRACT_ENDING_SOON_DAYS} days.`,
  suppliersRegistered: "Supplier profiles whose registration date is inside the period.",
  supplierActivity: "Per supplier: bids submitted inside the period on unsealed tenders you may see, and contracts created in the period within your scope.",
  supplierPerformance: "Completed human performance evaluations on the contracts you may see: the count and the plain average of their overall scores. No ranking or recommendation is computed.",
};

export type ReportId = "tender-summary" | "tender-participation" | "bid-statistics" | "award-summary" | "contract-summary" | "milestone-status" | "supplier-activity" | "supplier-performance" | "tender-timelines" | "tender-competition" | "contract-delivery";

export interface ReportDefinition {
  reportId: ReportId;
  title: string;
  description: string;
  /** The dashboard section whose read permission and scope this report reuses. */
  section: SectionKey;
  /** True when a Supplier must never run it (it would show competitor information). */
  notForSuppliers: boolean;
  periodMeaning: string;
}

export const REPORT_DEFINITIONS: readonly ReportDefinition[] = [
  { reportId: "tender-summary", title: "Tender summary", description: "Each tender in scope with its status, dates and estimated budget.", section: "tenders", notForSuppliers: false, periodMeaning: "tenders created in the period" },
  { reportId: "tender-participation", title: "Tender participation", description: "Bids received per tender (Closed and Awarded tenders only; open tenders are sealed).", section: "bids", notForSuppliers: true, periodMeaning: "bids submitted in the period" },
  { reportId: "bid-statistics", title: "Bid statistics", description: "Bid counts by status and compliance, and submissions over time. Counts only: no prices or proposals.", section: "bids", notForSuppliers: false, periodMeaning: "bids submitted in the period" },
  { reportId: "award-summary", title: "Award summary", description: "The current award of each tender and its status.", section: "awards", notForSuppliers: true, periodMeaning: "awards created in the period" },
  { reportId: "contract-summary", title: "Contract summary", description: "Contracts in scope with status, dates and amount.", section: "contracts", notForSuppliers: false, periodMeaning: "contracts created in the period" },
  { reportId: "milestone-status", title: "Milestone status", description: "Milestones of the contracts in scope, with status and the derived overdue flag.", section: "contracts", notForSuppliers: false, periodMeaning: "milestones due in the period" },
  { reportId: "supplier-activity", title: "Supplier activity", description: "Registered suppliers with their bids and contracts in scope.", section: "suppliers", notForSuppliers: true, periodMeaning: "activity inside the period" },
  { reportId: "supplier-performance", title: "Supplier performance summary", description: "Completed performance evaluations per supplier (count and plain average).", section: "performance", notForSuppliers: true, periodMeaning: "all completed evaluations (not period-limited)" },
  { reportId: "tender-timelines", title: "Tender timelines", description: "Days from creation to publication and the length of the bidding window, per tender, with plain averages.", section: "tenders", notForSuppliers: true, periodMeaning: "tenders created in the period" },
  { reportId: "tender-competition", title: "Tender competition", description: "Active bids per Closed or Awarded tender, with single-bid tenders flagged as a competition indicator.", section: "bids", notForSuppliers: true, periodMeaning: "bids submitted in the period" },
  { reportId: "contract-delivery", title: "Contract delivery and delay trends", description: "Milestones per month of due date (completed on time, completed late, overdue now) and contracts past their end date that are not Completed.", section: "contracts", notForSuppliers: true, periodMeaning: "milestones due in the period" },
];
