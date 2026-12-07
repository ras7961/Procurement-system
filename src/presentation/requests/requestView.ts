/** Pure helpers for the procurement-request screens. The server applies every real rule; this only decides which buttons to offer. */
export interface RequestDto {
  requestId: string; title: string; description: string; category: string; estimatedBudget: number; requestedBy: string; brokerId: string | null;
  status: string; decisionNote: string | null; tenderId: string | null; version: number; createdAt: string; updatedAt: string;
  history: Array<{ at: string; by: string; action: string; from: string | null; to: string; note: string | null }>;
}
export const REQUEST_STATUS_OPTIONS = ["Draft", "Submitted", "Under Review", "Approved", "Rejected", "Converted", "Cancelled"];
export interface RequestForm { title: string; description: string; category: string; estimatedBudget: string; brokerId: string }
export type RequestProblems = Partial<Record<keyof RequestForm, string>>;
export function requestProblems(f: RequestForm): RequestProblems {
  const p: RequestProblems = {};
  if (f.title.trim() === "" || f.title.trim().length > 200) p.title = "Enter a title of up to 200 characters.";
  if (f.description.trim() === "" || f.description.trim().length > 5000) p.description = "Describe the need (up to 5000 characters).";
  if (f.category.trim() === "" || f.category.trim().length > 100) p.category = "Enter a category of up to 100 characters.";
  const n = Number(f.estimatedBudget);
  if (f.estimatedBudget.trim() === "" || !Number.isFinite(n) || n <= 0) p.estimatedBudget = "Enter a budget greater than zero.";
  return p;
}
export const requestBody = (f: RequestForm) => ({ title: f.title.trim(), description: f.description.trim(), category: f.category.trim(), estimatedBudget: Number(f.estimatedBudget), ...(f.brokerId ? { brokerId: f.brokerId } : {}) });

export type RequestAction = "edit" | "assign" | "submit" | "cancel" | "startReview" | "approve" | "reject" | "return" | "convert";
/** The actions to show. Administrators raise and manage; only the assigned Broker reviews. */
export function requestActions(role: string | undefined, userId: string | undefined, r: Pick<RequestDto, "status" | "brokerId">): RequestAction[] {
  if (role === "Administrator") {
    if (r.status === "Draft") return ["edit", "assign", "submit", "cancel"];
    if (r.status === "Submitted") return ["assign", "cancel"];
    return [];
  }
  if (role === "Procurement Broker" && r.brokerId === userId) {
    if (r.status === "Submitted") return ["startReview"];
    if (r.status === "Under Review") return ["approve", "reject", "return"];
    if (r.status === "Approved") return ["convert"];
  }
  return [];
}
export const ACTION_PATH: Record<Exclude<RequestAction, "edit" | "assign" | "convert">, string> = { submit: "submit", cancel: "cancel", startReview: "start-review", approve: "approve", reject: "reject", return: "return" };
export const ACTION_LABEL: Record<RequestAction, string> = { edit: "Edit", assign: "Assign broker", submit: "Submit for review", cancel: "Cancel request", startReview: "Start review", approve: "Approve", reject: "Reject", return: "Return for changes", convert: "Convert to tender" };
export const NOTE_REQUIRED: readonly RequestAction[] = ["reject", "return"];
