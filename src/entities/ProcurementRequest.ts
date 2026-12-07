import { InvalidProcurementRequestException, InvalidRequestStatusException } from "./exceptions";

/**
 * Stage 18: a procurement REQUEST, raised by the organisation before any tender exists.
 *
 * Workflow:  Draft -> Submitted -> Under Review -> Approved -> Converted (a Draft tender was created from it)
 *            Under Review -> Rejected (final) | Draft (returned for changes);  Draft/Submitted -> Cancelled.
 * A request never publishes anything and is never visible to suppliers or committee members. Converting only creates a DRAFT tender;
 * the broker still edits and publishes it through the existing tender workflow.
 * Every step is added to `history` (who, when, what, note); nothing in it can be supplied by a client.
 */
export const REQUEST_STATUSES = ["Draft", "Submitted", "Under Review", "Approved", "Rejected", "Converted", "Cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_TITLE_MAX = 200;
export const REQUEST_DESCRIPTION_MAX = 5000;
export const REQUEST_CATEGORY_MAX = 100;
export const REQUEST_NOTE_MAX = 2000;
export const REQUEST_HISTORY_MAX = 100;

export interface RequestHistoryEntry { at: Date; by: string; action: string; from: RequestStatus | null; to: RequestStatus; note: string | null }

export interface ProcurementRequestProps {
  requestId: string;
  title: string;
  description: string;
  category: string;
  estimatedBudget: number;
  requestedBy: string;
  brokerId: string | null;
  status: RequestStatus;
  decisionNote: string | null;
  tenderId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  history: RequestHistoryEntry[];
}
export interface RequestContent { title: string; description: string; category: string; estimatedBudget: number }

const text = (v: unknown, field: string, max: number, issues: string[]): string => {
  if (typeof v !== "string" || v.trim() === "") { issues.push(`${field} is required`); return ""; }
  if (v.trim().length > max) { issues.push(`${field} must be at most ${max} characters`); return ""; }
  return v.trim();
};
export function readRequestContent(raw: Record<string, unknown>, issues: string[]): RequestContent {
  const budget = raw.estimatedBudget;
  if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) issues.push("estimatedBudget must be a number greater than zero");
  return {
    title: text(raw.title, "title", REQUEST_TITLE_MAX, issues),
    description: text(raw.description, "description", REQUEST_DESCRIPTION_MAX, issues),
    category: text(raw.category, "category", REQUEST_CATEGORY_MAX, issues),
    estimatedBudget: typeof budget === "number" && Number.isFinite(budget) && budget > 0 ? budget : 0,
  };
}
export function readNote(value: unknown, required: boolean, issues: string[]): string | null {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) { if (required) issues.push("a note is required"); return null; }
  if (typeof value !== "string" || value.trim().length > REQUEST_NOTE_MAX) { issues.push(`note must be text of at most ${REQUEST_NOTE_MAX} characters`); return null; }
  return value.trim();
}

/** Which operation moves the request where. */
const STEPS = {
  submit: { from: ["Draft"], to: "Submitted" },
  startReview: { from: ["Submitted"], to: "Under Review" },
  approve: { from: ["Under Review"], to: "Approved" },
  reject: { from: ["Under Review"], to: "Rejected" },
  returnForChanges: { from: ["Under Review"], to: "Draft" },
  convert: { from: ["Approved"], to: "Converted" },
  cancel: { from: ["Draft", "Submitted"], to: "Cancelled" },
} as const satisfies Record<string, { from: readonly RequestStatus[]; to: RequestStatus }>;
export type RequestStep = keyof typeof STEPS;

export class ProcurementRequest {
  #p: ProcurementRequestProps;
  private constructor(p: ProcurementRequestProps) { this.#p = p; }

  static create(input: { requestId: string; requestedBy: string; brokerId?: string | null; now: Date } & Record<string, unknown>): ProcurementRequest {
    const issues: string[] = [];
    const content = readRequestContent(input, issues);
    if (issues.length > 0) throw new InvalidProcurementRequestException(issues);
    return new ProcurementRequest({ requestId: input.requestId, ...content, requestedBy: input.requestedBy, brokerId: input.brokerId ?? null, status: "Draft", decisionNote: null, tenderId: null, version: 1, createdAt: input.now, updatedAt: input.now, history: [{ at: input.now, by: input.requestedBy, action: "create", from: null, to: "Draft", note: null }] });
  }
  /** Rebuilds a stored request (repository use). */
  static restore(p: ProcurementRequestProps): ProcurementRequest {
    if (!(REQUEST_STATUSES as readonly string[]).includes(p.status)) throw new InvalidProcurementRequestException(["status is not valid"]);
    return new ProcurementRequest({ ...p, history: p.history.map((h) => ({ ...h })) });
  }

  get requestId() { return this.#p.requestId; }
  get status() { return this.#p.status; }
  get requestedBy() { return this.#p.requestedBy; }
  get brokerId() { return this.#p.brokerId; }
  get tenderId() { return this.#p.tenderId; }
  get version() { return this.#p.version; }
  get title() { return this.#p.title; }
  get description() { return this.#p.description; }
  get category() { return this.#p.category; }
  get estimatedBudget() { return this.#p.estimatedBudget; }

  /** Content can change only while the request is a Draft (including one returned for changes). */
  edit(changes: Record<string, unknown>, by: string, now: Date): void {
    this.#assert("Draft", "edit");
    const merged = { title: this.#p.title, description: this.#p.description, category: this.#p.category, estimatedBudget: this.#p.estimatedBudget, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) };
    const issues: string[] = [];
    const content = readRequestContent(merged, issues);
    if (issues.length > 0) throw new InvalidProcurementRequestException(issues);
    this.#p = { ...this.#p, ...content, updatedAt: now, version: this.#p.version + 1 };
    this.#log("edit", by, now, this.#p.status, null);
  }
  /** The responsible broker can be named or changed until the broker starts reviewing. */
  assignBroker(brokerId: string, by: string, now: Date): void {
    if (this.#p.status !== "Draft" && this.#p.status !== "Submitted") throw new InvalidRequestStatusException(this.#p.status, "assign broker");
    this.#p = { ...this.#p, brokerId, updatedAt: now, version: this.#p.version + 1 };
    this.#log("assign-broker", by, now, this.#p.status, null);
  }
  /** Applies one workflow step. `submit` needs a broker; reject and return need a note. */
  step(step: RequestStep, by: string, now: Date, note: string | null = null, tenderId: string | null = null): void {
    const rule = STEPS[step];
    if (!(rule.from as readonly RequestStatus[]).includes(this.#p.status)) throw new InvalidRequestStatusException(this.#p.status, step);
    if (step === "submit" && this.#p.brokerId === null) throw new InvalidProcurementRequestException(["a Procurement Broker must be assigned before the request is submitted"]);
    if ((step === "reject" || step === "returnForChanges") && note === null) throw new InvalidProcurementRequestException(["a note is required"]);
    const from = this.#p.status;
    this.#p = { ...this.#p, status: rule.to, decisionNote: note ?? this.#p.decisionNote, tenderId: step === "convert" ? tenderId : this.#p.tenderId, updatedAt: now, version: this.#p.version + 1 };
    this.#log(step, by, now, from, note);
  }
  #assert(status: RequestStatus, operation: string) { if (this.#p.status !== status) throw new InvalidRequestStatusException(this.#p.status, operation); }
  #log(action: string, by: string, at: Date, from: RequestStatus | null, note: string | null) {
    const history = [...this.#p.history, { at, by, action, from, to: this.#p.status, note }].slice(-REQUEST_HISTORY_MAX);
    this.#p = { ...this.#p, history };
  }
  toProps(): ProcurementRequestProps { return { ...this.#p, history: this.#p.history.map((h) => ({ ...h })) }; }
  toJSON() { return this.toProps(); }
}
