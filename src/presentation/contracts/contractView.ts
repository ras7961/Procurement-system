/** Pure helpers for contract screens: which actions a status OFFERS (the server enforces who may do them) and form checks. */
export interface ContractDto { contractId: string; contractReference: string; tenderId: string; supplierId: string; awardId: string; contractTitle: string; contractDescription: string; contractAmount: number; originalContractAmount: number; startDate: string; endDate: string; termsAndConditions: string; status: string; amendmentCount: number }
export interface MilestoneHistoryDto { at: string; by: string; action: string; from: string | null; to: string | null; note: string | null }
export interface MilestoneDto { milestoneId: string; contractId: string; milestoneName: string; description: string; dueDate: string; paymentAmount: number; status: string; completionDate: string | null; deliverableSubmittedAt: string | null; deliverableSubmittedBy?: string | null; verificationNotes?: string | null; verifiedBy?: string | null; verifiedAt?: string | null; evidenceReferences?: string[]; history?: MilestoneHistoryDto[] }
export type ContractAction = "activate" | "suspend" | "resume" | "terminate" | "complete";
/** Contracts that are finished (completed or terminated) are shown apart from the ones still running or not yet started. */
export const CLOSED_CONTRACT_STATUSES: readonly string[] = ["Completed", "Terminated"];
export const isClosedContract = (status: string): boolean => CLOSED_CONTRACT_STATUSES.includes(status);
export function contractActions(status: string): ContractAction[] {
  switch (status) {
    case "Draft": return ["activate"];
    case "Active": return ["suspend", "complete", "terminate"];
    case "Suspended": return ["resume", "terminate"];
    default: return [];
  }
}
export const CONTRACT_ACTION_TEXT: Record<ContractAction, { label: string; confirm: string; needsReason: boolean }> = {
  activate: { label: "Activate", confirm: "The contract becomes active and milestone work can begin.", needsReason: false },
  suspend: { label: "Suspend", confirm: "Work on the contract is paused.", needsReason: true },
  resume: { label: "Resume", confirm: "The contract becomes active again.", needsReason: false },
  complete: { label: "Complete", confirm: "The contract is closed as completed.", needsReason: false },
  terminate: { label: "Terminate", confirm: "The contract ends early. This cannot be undone.", needsReason: true },
};
export type MilestoneAction = "start" | "submit-deliverable" | "verify" | "approve" | "reject";
/** Supplier-side steps vs staff-side steps for a milestone status. */
export function milestoneActions(status: string, side: "supplier" | "staff"): MilestoneAction[] {
  if (side === "supplier") return status === "Pending" ? ["start"] : status === "In Progress" ? ["submit-deliverable"] : [];
  return status === "In Progress" ? ["verify", "approve", "reject"] : [];
}
export interface MilestoneForm { milestoneName: string; description: string; dueDate: string; paymentAmount: string }
export function milestoneProblems(f: MilestoneForm): Partial<Record<keyof MilestoneForm, string>> {
  const p: Partial<Record<keyof MilestoneForm, string>> = {};
  if (f.milestoneName.trim() === "") p.milestoneName = "Enter a name.";
  if (f.description.trim() === "") p.description = "Enter a description.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.dueDate)) p.dueDate = "Choose a due date.";
  const n = Number(f.paymentAmount);
  if (f.paymentAmount.trim() === "" || !Number.isFinite(n) || n < 0) p.paymentAmount = "Enter a payment amount (0 or more).";
  return p;
}
export interface ContractForm { awardId: string; contractTitle: string; contractDescription: string; contractAmount: string; startDate: string; endDate: string; termsAndConditions: string }
export function contractProblems(f: ContractForm): Partial<Record<keyof ContractForm, string>> {
  const p: Partial<Record<keyof ContractForm, string>> = {};
  for (const k of ["awardId", "contractTitle", "contractDescription", "termsAndConditions"] as const) if (f[k].trim() === "") p[k] = "This field is required.";
  const n = Number(f.contractAmount);
  if (f.contractAmount.trim() === "" || !Number.isFinite(n) || n <= 0) p.contractAmount = "Enter an amount greater than zero.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.startDate)) p.startDate = "Choose a start date.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.endDate)) p.endDate = "Choose an end date.";
  else if (/^\d{4}-\d{2}-\d{2}$/.test(f.startDate) && f.endDate < f.startDate) p.endDate = "The end date must not be before the start date.";
  return p;
}

export interface AmendmentDto { amendmentId: string; sequence: number; reason: string; effectiveDate: string; changes: { field: string; previousValue: string | number; newValue: string | number }[]; recordedBy: string; recordedAt: string }
export interface AmendmentForm { reason: string; effectiveDate: string; contractAmount: string; endDate: string; termsAndConditions: string; contractDescription: string }
export const EMPTY_AMENDMENT: AmendmentForm = { reason: "", effectiveDate: "", contractAmount: "", endDate: "", termsAndConditions: "", contractDescription: "" };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Client-side checks that mirror the server's strict body: a reason, an effective date and at least one change. The server stays authoritative. */
export function amendmentProblems(f: AmendmentForm): Partial<Record<keyof AmendmentForm | "changes", string>> {
  const p: Partial<Record<keyof AmendmentForm | "changes", string>> = {};
  if (f.reason.trim() === "") p.reason = "Enter the reason for the amendment.";
  if (!DATE.test(f.effectiveDate)) p.effectiveDate = "Choose an effective date.";
  if (f.contractAmount.trim() !== "" && !(Number.isFinite(Number(f.contractAmount)) && Number(f.contractAmount) > 0)) p.contractAmount = "Enter an amount greater than zero.";
  if (f.endDate !== "" && !DATE.test(f.endDate)) p.endDate = "Choose a valid end date.";
  if (Object.keys(amendmentChanges(f)).length === 0) p.changes = "Change at least one of: amount, end date, terms, description.";
  return p;
}
export function amendmentChanges(f: AmendmentForm): { contractAmount?: number; endDate?: string; termsAndConditions?: string; contractDescription?: string } {
  const c: { contractAmount?: number; endDate?: string; termsAndConditions?: string; contractDescription?: string } = {};
  if (f.contractAmount.trim() !== "") c.contractAmount = Number(f.contractAmount);
  if (f.endDate !== "") c.endDate = f.endDate;
  if (f.termsAndConditions.trim() !== "") c.termsAndConditions = f.termsAndConditions.trim();
  if (f.contractDescription.trim() !== "") c.contractDescription = f.contractDescription.trim();
  return c;
}

export interface PerformanceDto { performanceId: string; contractId: string; supplierId: string; deliveryScore: number | null; qualityScore: number | null; complianceScore: number | null; communicationScore: number | null; overallScore: number | null; comments: string; evidenceReferences: string[]; evaluationDate: string | null; status: string }
export const SCORE_FIELDS = ["deliveryScore", "qualityScore", "complianceScore", "communicationScore"] as const;
export type ScoreField = (typeof SCORE_FIELDS)[number];
export interface PerformanceForm { deliveryScore: string; qualityScore: string; complianceScore: string; communicationScore: string; comments: string; evidence: string }
export const EMPTY_PERFORMANCE: PerformanceForm = { deliveryScore: "", qualityScore: "", complianceScore: "", communicationScore: "", comments: "", evidence: "" };
export function performanceForm(r: PerformanceDto): PerformanceForm {
  const s = (n: number | null) => (n === null || n === undefined ? "" : String(n));
  return { deliveryScore: s(r.deliveryScore), qualityScore: s(r.qualityScore), complianceScore: s(r.complianceScore), communicationScore: s(r.communicationScore), comments: r.comments ?? "", evidence: (r.evidenceReferences ?? []).join("\n") };
}
export function performanceProblems(f: PerformanceForm): Partial<Record<keyof PerformanceForm, string>> {
  const p: Partial<Record<keyof PerformanceForm, string>> = {};
  for (const k of SCORE_FIELDS) { const v = f[k].trim(); if (v !== "" && !(Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100)) p[k] = "Enter a score from 0 to 100."; }
  if (f.comments.length > 2000) p.comments = "At most 2000 characters.";
  if (f.evidence.split("\n").map((x) => x.trim()).filter(Boolean).length > 20) p.evidence = "At most 20 evidence references.";
  return p;
}
export function performanceBody(f: PerformanceForm) {
  const b: Record<string, unknown> = {};
  for (const k of SCORE_FIELDS) if (f[k].trim() !== "") b[k] = Number(f[k]);
  if (f.comments.trim() !== "") b.comments = f.comments.trim();
  const ev = f.evidence.split("\n").map((x) => x.trim()).filter(Boolean);
  if (ev.length > 0) b.evidenceReferences = ev;
  return b;
}
/** A record may be completed only once all four human scores are present. */
export const canCompletePerformance = (r: PerformanceDto): boolean => r.status !== "Completed" && SCORE_FIELDS.every((k) => typeof r[k] === "number");
