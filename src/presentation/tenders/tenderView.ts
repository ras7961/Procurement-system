/** Pure helpers for the tender screens (no React, no fetch): form checks, request bodies, and which actions a status offers. The API validates again. */
export const TENDER_STATUS_OPTIONS = ["Draft", "Published", "Closed", "Awarded", "Cancelled"] as const;
/** Tenders that have reached an end state (awarded or cancelled) are shown apart from the ones still running. */
export const CLOSED_TENDER_STATUSES: readonly string[] = ["Awarded", "Cancelled"];
export const isClosedTender = (status: string): boolean => CLOSED_TENDER_STATUSES.includes(status);
export const LIMITS = { title: 200, description: 5000, category: 100 };

export interface TenderDto {
  tenderId: string; title: string; description: string; category: string; estimatedBudget: number; requirements: string[]; evaluationCriteria: string[];
  publicationDate: string | null; submissionDeadline: string; status: string; brokerId: string; createdAt: string; openForSubmissions: boolean;
}
export interface TenderForm { title: string; description: string; category: string; estimatedBudget: string; submissionDeadline: string; requirements: string; evaluationCriteria: string }
export const emptyTenderForm: TenderForm = { title: "", description: "", category: "", estimatedBudget: "", submissionDeadline: "", requirements: "", evaluationCriteria: "" };

export const lines = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");

/** datetime-local value (browser local time, "YYYY-MM-DDTHH:mm") -> ISO UTC text, or null when it is not a real date. */
export function localToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
export function isoToLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export type TenderProblems = Partial<Record<keyof TenderForm, string>>;
export function tenderProblems(f: TenderForm, now: Date = new Date()): TenderProblems {
  const p: TenderProblems = {};
  if (f.title.trim() === "") p.title = "Enter a title."; else if (f.title.trim().length > LIMITS.title) p.title = `At most ${LIMITS.title} characters.`;
  if (f.description.trim() === "") p.description = "Enter a description."; else if (f.description.trim().length > LIMITS.description) p.description = `At most ${LIMITS.description} characters.`;
  if (f.category.trim() === "") p.category = "Enter a category."; else if (f.category.trim().length > LIMITS.category) p.category = `At most ${LIMITS.category} characters.`;
  const budget = Number(f.estimatedBudget);
  if (f.estimatedBudget.trim() === "" || !Number.isFinite(budget) || budget <= 0) p.estimatedBudget = "Enter a budget greater than zero.";
  const iso = localToIso(f.submissionDeadline);
  if (iso === null) p.submissionDeadline = "Choose the submission deadline."; else if (new Date(iso) <= now) p.submissionDeadline = "The deadline must be in the future.";
  return p;
}
export function tenderBody(f: TenderForm) {
  return { title: f.title.trim(), description: f.description.trim(), category: f.category.trim(), estimatedBudget: Number(f.estimatedBudget), requirements: lines(f.requirements), evaluationCriteria: lines(f.evaluationCriteria), submissionDeadline: localToIso(f.submissionDeadline) as string };
}
export const formFromTender = (t: TenderDto): TenderForm => ({ title: t.title, description: t.description, category: t.category, estimatedBudget: String(t.estimatedBudget), submissionDeadline: isoToLocal(t.submissionDeadline), requirements: t.requirements.join("\n"), evaluationCriteria: t.evaluationCriteria.join("\n") });

/** Which lifecycle actions to OFFER for a status. The server still decides whether the caller may perform them. */
export type TenderAction = "edit" | "publish" | "close" | "cancel" | "delete";
export function actionsFor(status: string, canManage: boolean): TenderAction[] {
  if (!canManage) return [];
  switch (status) {
    case "Draft": return ["edit", "publish", "delete"];
    case "Published": return ["close", "cancel"];
    default: return [];
  }
}
export const ACTION_TEXT: Record<Exclude<TenderAction, "edit">, { label: string; confirm: string }> = {
  publish: { label: "Publish", confirm: "Publishing makes this tender visible to suppliers and opens it for bids." },
  close: { label: "Close", confirm: "Closing stops new bids and opens the tender to evaluation. This cannot be undone." },
  cancel: { label: "Cancel tender", confirm: "Cancelling ends this tender without an award. This cannot be undone." },
  delete: { label: "Delete draft", confirm: "The draft will be permanently deleted." },
};
export const filterByText = (tenders: TenderDto[], text: string): TenderDto[] => {
  const q = text.trim().toLowerCase();
  return q === "" ? tenders : tenders.filter((t) => `${t.title} ${t.category} ${t.description}`.toLowerCase().includes(q));
};
