import { InvalidMilestoneDataException, InvalidMilestoneStatusException } from "./exceptions";

/**
 * ODD: entities.ContractMilestone. A stage or deliverable of a contract.
 *
 * Workflow (ODD operations updateProgress, submitDeliverable, verifyMilestone, approveMilestone, rejectMilestone):
 *   Pending --start--> In Progress --submitDeliverable--> (deliverable recorded) --verify--> (verified) --approve--> Completed
 *   a recorded deliverable can instead be rejected -> Rejected; a Rejected milestone is started again -> In Progress.
 * Completed is final. Every step is added to `history` (who, when, what, notes), and a changed due date keeps the original.
 *
 * "Overdue" is DERIVED, never stored: a milestone that is not Completed and whose due date is before the reference time.
 * (The ODD's "Delayed" status is therefore not stored: it would go stale as time passes.)
 *
 * Delivery and payment: the documents define only `paymentAmount` (the amount tied to the milestone) and the deliverable steps
 * above. No payment is processed or recorded here; "approved payment amount" is information derived from Completed milestones.
 * Evidence is a list of document references (ids or names), because no document-storage module exists yet.
 */
export const MILESTONE_STATUSES = ["Pending", "In Progress", "Completed", "Rejected"] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];
export type MilestoneAction = "start" | "submit-deliverable" | "verify" | "approve" | "reject";

export const MAX_EVIDENCE_REFERENCES = 20;
export const MAX_MILESTONE_HISTORY = 200;

export interface MilestoneHistoryEntry {
  at: Date;
  by: string;
  action: string;
  from: string | null;
  to: string | null;
  note: string | null;
}

export interface ContractMilestoneProps {
  milestoneId: string;
  contractId: string;
  milestoneName: string;
  description: string;
  dueDate: Date;
  /** The due date first set; never changes. */
  originalDueDate: Date;
  paymentAmount: number;
  status: MilestoneStatus;
  completionDate: Date | null;
  evidenceReferences: string[];
  deliverableSubmittedAt: Date | null;
  deliverableSubmittedBy: string | null;
  verificationNotes: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
  version: number;
  createdAt: Date;
  createdBy: string;
  updatedAt: Date;
  history: MilestoneHistoryEntry[];
}

const validDate = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime());
const copyHistory = (h: MilestoneHistoryEntry[]) => h.map((e) => ({ ...e, at: new Date(e.at) }));

function validateDetails(name: string, description: string, paymentAmount: number): string[] {
  const issues: string[] = [];
  if (typeof name !== "string" || name.trim() === "" || name.length > 200) issues.push("milestoneName must be 1 to 200 characters");
  if (typeof description !== "string" || description.trim() === "" || description.length > 2000) issues.push("description must be 1 to 2000 characters");
  if (typeof paymentAmount !== "number" || !Number.isFinite(paymentAmount) || paymentAmount < 0 || paymentAmount > 1e15) issues.push("paymentAmount must be zero or a positive number");
  return issues;
}

function cleanReferences(refs: unknown): string[] {
  if (!Array.isArray(refs)) throw new InvalidMilestoneDataException(["evidenceReferences must be a list"]);
  const out = refs.map((r) => (typeof r === "string" ? r.trim() : ""));
  if (out.length === 0 || out.length > MAX_EVIDENCE_REFERENCES || out.some((r) => r === "" || r.length > 200)) {
    throw new InvalidMilestoneDataException([`evidenceReferences must list 1 to ${MAX_EVIDENCE_REFERENCES} references of up to 200 characters`]);
  }
  return out;
}

export class ContractMilestone {
  #p: ContractMilestoneProps;

  private constructor(props: ContractMilestoneProps) {
    this.#p = this.#copy(props);
  }

  static create(input: { milestoneId: string; contractId: string; milestoneName: string; description: string; dueDate: Date; paymentAmount: number; createdBy: string; now: Date }): ContractMilestone {
    const issues = validateDetails(input.milestoneName, input.description, input.paymentAmount);
    if (!validDate(input.dueDate)) issues.push("dueDate must be a valid date");
    if (issues.length > 0) throw new InvalidMilestoneDataException(issues);
    return new ContractMilestone({
      milestoneId: input.milestoneId,
      contractId: input.contractId,
      milestoneName: input.milestoneName.trim(),
      description: input.description.trim(),
      dueDate: input.dueDate,
      originalDueDate: input.dueDate,
      paymentAmount: input.paymentAmount,
      status: "Pending",
      completionDate: null,
      evidenceReferences: [],
      deliverableSubmittedAt: null,
      deliverableSubmittedBy: null,
      verificationNotes: null,
      verifiedBy: null,
      verifiedAt: null,
      version: 1,
      createdAt: input.now,
      createdBy: input.createdBy,
      updatedAt: input.now,
      history: [{ at: input.now, by: input.createdBy, action: "created", from: null, to: "Pending", note: null }],
    });
  }

  static restore(props: ContractMilestoneProps): ContractMilestone {
    return new ContractMilestone(props);
  }

  /** ODD updateMilestone(): name, description, payment amount. Not once Completed. */
  updateDetails(changes: { milestoneName?: string; description?: string; paymentAmount?: number }, by: string, now: Date): void {
    this.#requireNotCompleted("update the milestone");
    const name = changes.milestoneName ?? this.#p.milestoneName;
    const description = changes.description ?? this.#p.description;
    const amount = changes.paymentAmount ?? this.#p.paymentAmount;
    const issues = validateDetails(name, description, amount);
    if (issues.length > 0) throw new InvalidMilestoneDataException(issues);
    if (name.trim() === this.#p.milestoneName && description.trim() === this.#p.description && amount === this.#p.paymentAmount) return;
    this.#p = { ...this.#p, milestoneName: name.trim(), description: description.trim(), paymentAmount: amount, ...this.#touch(now), history: this.#add({ at: now, by, action: "details updated", from: null, to: null, note: null }) };
  }

  /** ODD assignDueDate(): the previous due date stays in the history. A reason is required. */
  assignDueDate(dueDate: Date, by: string, now: Date, reason: string): void {
    this.#requireNotCompleted("change the due date");
    if (!validDate(dueDate)) throw new InvalidMilestoneDataException(["dueDate must be a valid date"]);
    if (typeof reason !== "string" || reason.trim() === "" || reason.length > 1000) throw new InvalidMilestoneDataException(["a reason of up to 1000 characters is required to change the due date"]);
    if (dueDate.getTime() === this.#p.dueDate.getTime()) return;
    this.#p = { ...this.#p, dueDate, ...this.#touch(now), history: this.#add({ at: now, by, action: "due date changed", from: this.#p.dueDate.toISOString(), to: dueDate.toISOString(), note: reason.trim() }) };
  }

  /** The single entry point for the workflow steps. `notes` is required for reject and optional otherwise. */
  progress(action: MilestoneAction, by: string, now: Date, input: { notes?: string; evidenceReferences?: string[] } = {}): void {
    const notes = input.notes?.trim() ?? "";
    if (notes.length > 2000) throw new InvalidMilestoneDataException(["notes must be at most 2000 characters"]);
    const p = this.#p;
    switch (action) {
      case "start":
        if (p.status !== "Pending" && p.status !== "Rejected") throw new InvalidMilestoneStatusException(p.status, action);
        this.#p = { ...p, status: "In Progress", ...this.#clearDeliverable(), ...this.#touch(now), history: this.#add({ at: now, by, action, from: p.status, to: "In Progress", note: notes || null }) };
        return;
      case "submit-deliverable": {
        if (p.status !== "In Progress") throw new InvalidMilestoneStatusException(p.status, action);
        const refs = cleanReferences(input.evidenceReferences);
        this.#p = { ...p, evidenceReferences: refs, deliverableSubmittedAt: now, deliverableSubmittedBy: by, verificationNotes: null, verifiedBy: null, verifiedAt: null, ...this.#touch(now), history: this.#add({ at: now, by, action, from: null, to: null, note: `${refs.length} evidence reference(s)${notes ? `: ${notes}` : ""}` }) };
        return;
      }
      case "verify":
        if (p.status !== "In Progress" || p.deliverableSubmittedAt === null) throw new InvalidMilestoneStatusException(p.status, "verify (a deliverable must be submitted first)");
        if (notes === "") throw new InvalidMilestoneDataException(["verification notes are required"]);
        this.#p = { ...p, verificationNotes: notes, verifiedBy: by, verifiedAt: now, ...this.#touch(now), history: this.#add({ at: now, by, action, from: null, to: null, note: notes }) };
        return;
      case "approve":
        if (p.status !== "In Progress" || p.verifiedAt === null) throw new InvalidMilestoneStatusException(p.status, "approve (the deliverable must be verified first)");
        this.#p = { ...p, status: "Completed", completionDate: now, ...this.#touch(now), history: this.#add({ at: now, by, action, from: "In Progress", to: "Completed", note: notes || null }) };
        return;
      case "reject":
        if (p.status !== "In Progress" || p.deliverableSubmittedAt === null) throw new InvalidMilestoneStatusException(p.status, "reject (a deliverable must be submitted first)");
        if (notes === "") throw new InvalidMilestoneDataException(["a reason is required to reject a deliverable"]);
        this.#p = { ...p, status: "Rejected", verificationNotes: notes, verifiedBy: by, verifiedAt: now, ...this.#touch(now), history: this.#add({ at: now, by, action, from: "In Progress", to: "Rejected", note: notes }) };
        return;
      default:
        throw new InvalidMilestoneDataException(["unknown action"]);
    }
  }

  /** Derived: not Completed and past its due date. */
  isOverdue(reference: Date): boolean {
    return this.#p.status !== "Completed" && this.#p.dueDate.getTime() < reference.getTime();
  }

  get milestoneId(): string { return this.#p.milestoneId; }
  get contractId(): string { return this.#p.contractId; }
  get status(): MilestoneStatus { return this.#p.status; }
  get dueDate(): Date { return new Date(this.#p.dueDate); }
  get paymentAmount(): number { return this.#p.paymentAmount; }
  get version(): number { return this.#p.version; }

  toProps(): ContractMilestoneProps {
    return this.#copy(this.#p);
  }

  /** `now` is needed for the derived overdue flag. */
  toJSON(now?: Date) {
    const p = this.toProps();
    const iso = (d: Date | null) => (d === null ? null : d.toISOString());
    return {
      ...p,
      dueDate: p.dueDate.toISOString(),
      originalDueDate: p.originalDueDate.toISOString(),
      completionDate: iso(p.completionDate),
      deliverableSubmittedAt: iso(p.deliverableSubmittedAt),
      verifiedAt: iso(p.verifiedAt),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      history: p.history.map((e) => ({ ...e, at: e.at.toISOString() })),
      ...(now === undefined ? {} : { isOverdue: this.isOverdue(now) }),
    };
  }

  #clearDeliverable() {
    return { evidenceReferences: [], deliverableSubmittedAt: null, deliverableSubmittedBy: null, verificationNotes: null, verifiedBy: null, verifiedAt: null };
  }
  #touch(now: Date) {
    return { version: this.#p.version + 1, updatedAt: now };
  }
  #add(entry: MilestoneHistoryEntry): MilestoneHistoryEntry[] {
    if (this.#p.history.length >= MAX_MILESTONE_HISTORY) throw new InvalidMilestoneDataException(["the milestone history is full"]);
    return [...this.#p.history, entry];
  }
  #requireNotCompleted(operation: string) {
    if (this.#p.status === "Completed") throw new InvalidMilestoneStatusException(this.#p.status, operation);
  }
  #copy(p: ContractMilestoneProps): ContractMilestoneProps {
    const d = (x: Date | null) => (x === null ? null : new Date(x));
    return { ...p, dueDate: new Date(p.dueDate), originalDueDate: new Date(p.originalDueDate), completionDate: d(p.completionDate), deliverableSubmittedAt: d(p.deliverableSubmittedAt), verifiedAt: d(p.verifiedAt), createdAt: new Date(p.createdAt), updatedAt: new Date(p.updatedAt), evidenceReferences: [...p.evidenceReferences], history: copyHistory(p.history) };
  }
}
