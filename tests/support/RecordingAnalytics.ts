import type { AnalyticsRepositoryInterface, AnalyticsScope } from "@/interfaces/repositories/AnalyticsRepositoryInterface";

/** IN-MEMORY recording FAKE of the analytics repository (not MongoDB): empty results, and a log of every scope the use case passed. */
const zeroCounts = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, 0]));

export class RecordingAnalytics implements AnalyticsRepositoryInterface {
  scopes: AnalyticsScope[] = [];
  calls: string[] = [];
  #see(name: string, scope?: AnalyticsScope) { this.calls.push(name); if (scope) this.scopes.push(scope); }
  async tenderStatusCounts(s: AnalyticsScope) { this.#see("tenderStatusCounts", s); return zeroCounts(["Draft", "Published", "Closed", "Awarded", "Cancelled"]) as never; }
  async tenderCreatedSeries(s: AnalyticsScope) { this.#see("tenderCreatedSeries", s); return []; }
  async bidSummary(s: AnalyticsScope) { this.#see("bidSummary", s); return { total: 0, byStatus: zeroCounts(["Submitted", "Under Evaluation", "Accepted", "Rejected", "Withdrawn"]) as never, byCompliance: { Compliant: 0, NonCompliant: 0 }, trend: [], sealedTenders: 0 }; }
  async bidsByTender(s: AnalyticsScope) { this.#see("bidsByTender", s); return []; }
  async awardStatusCounts(s: AnalyticsScope) { this.#see("awardStatusCounts", s); return zeroCounts(["PendingApproval", "Approved", "Rejected", "ReturnedForReevaluation"]) as never; }
  async contractStatusCounts(s: AnalyticsScope) { this.#see("contractStatusCounts", s); return zeroCounts(["Draft", "Active", "Completed", "Terminated", "Suspended"]) as never; }
  async contractsEndingBetween(s: AnalyticsScope) { this.#see("contractsEndingBetween", s); return []; }
  async milestoneCounts(s: AnalyticsScope) { this.#see("milestoneCounts", s); return { total: 0, byStatus: zeroCounts(["Pending", "In Progress", "Completed", "Rejected"]) as never, overdue: 0, upcoming: 0 }; }
  async supplierCounts() { this.#see("supplierCounts"); return { registered: 0, byVerification: { Pending: 0, Verified: 0, Rejected: 0 } }; }
  async supplierActivity(s: AnalyticsScope) { this.#see("supplierActivity", s); return { rows: [], truncated: false }; }
  async performanceSummary(s: AnalyticsScope) { this.#see("performanceSummary", s); return { rows: [], truncated: false }; }
  async tenderRows(s: AnalyticsScope) { this.#see("tenderRows", s); return { rows: [], truncated: false }; }
  async awardRows(s: AnalyticsScope) { this.#see("awardRows", s); return { rows: [], truncated: false }; }
  async contractRows(s: AnalyticsScope) { this.#see("contractRows", s); return { rows: [], truncated: false }; }
  async milestoneRows(s: AnalyticsScope) { this.#see("milestoneRows", s); return { rows: [], truncated: false }; }
}

