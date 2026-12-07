import { InvalidCommitteeAssignmentException } from "./exceptions";

/**
 * Tender-specific Evaluation Committee assignment (approved Stage 3 decision 1; Directive No. 1073/2025 as cited by the project).
 * NOT an ODD class: the ODD defines no assignment record, so this is the "own record that references tenderId" the Tender entity
 * header anticipated. One record per (tender, evaluator), never deleted: removing a member marks the record Removed and keeps who/when.
 * A removed member cannot be re-assigned to the same tender (the unique (tenderId, evaluatorId) key keeps the history intact).
 *
 * Conflict of interest: the assigned member records ONE declaration (conflict or no conflict, with optional details). Only a member
 * with an Active assignment and a declaration of "no conflict" counts toward the minimum of three and may read bids or evaluate.
 * The legal content of the declaration (Directive articles) is not modelled beyond this yes/no plus details.
 */
export const ASSIGNMENT_STATUSES = ["Active", "Removed"] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
export const MIN_COMMITTEE_MEMBERS = 3;
export const CONFLICT_DETAILS_MAX_LENGTH = 1000;

export interface ConflictDeclaration {
  hasConflict: boolean;
  details: string;
  declaredAt: Date;
}

export interface CommitteeAssignmentProps {
  assignmentId: string;
  tenderId: string;
  evaluatorId: string;
  assignedBy: string;
  assignedAt: Date;
  status: AssignmentStatus;
  removedBy: string | null;
  removedAt: Date | null;
  declaration: ConflictDeclaration | null;
  /** Stage 10.3A. When the member should have finished evaluating this tender; set by the Administrator. Null = no deadline. */
  evaluationDeadline: Date | null;
}

/** What callers may pass: `evaluationDeadline` may be left out (no deadline), so records stored before Stage 10.3A restore unchanged. */
export type CommitteeAssignmentInput = Omit<CommitteeAssignmentProps, "evaluationDeadline"> & { evaluationDeadline?: Date | null };

const validDate = (value: unknown): value is Date => value instanceof Date && !Number.isNaN(value.getTime());

export class CommitteeAssignment {
  #props: CommitteeAssignmentProps;
  private constructor(props: CommitteeAssignmentProps) {
    this.#props = props;
  }

  static assign(input: { assignmentId: string; tenderId: string; evaluatorId: string; assignedBy: string; now: Date }): CommitteeAssignment {
    return CommitteeAssignment.restore({ ...input, assignedAt: input.now, status: "Active", removedBy: null, removedAt: null, declaration: null, evaluationDeadline: null });
  }

  static restore(input: CommitteeAssignmentInput): CommitteeAssignment {
    const props: CommitteeAssignmentProps = { ...input, evaluationDeadline: input?.evaluationDeadline ?? null };
    const issues: string[] = [];
    for (const key of ["assignmentId", "tenderId", "evaluatorId", "assignedBy"] as const) {
      if (typeof props[key] !== "string" || props[key].trim() === "") issues.push(`${key} is required`);
    }
    if (!validDate(props.assignedAt)) issues.push("assignedAt is invalid");
    if (!(ASSIGNMENT_STATUSES as readonly string[]).includes(props.status)) issues.push("status is invalid");
    if (props.status === "Removed" && (props.removedBy === null || !validDate(props.removedAt))) issues.push("a removed assignment needs removedBy and removedAt");
    if (props.declaration !== null) {
      const d = props.declaration;
      if (typeof d.hasConflict !== "boolean" || typeof d.details !== "string" || d.details.length > CONFLICT_DETAILS_MAX_LENGTH || !validDate(d.declaredAt)) issues.push("declaration is invalid");
    }
    if (props.evaluationDeadline !== null && !validDate(props.evaluationDeadline)) issues.push("evaluationDeadline is invalid");
    if (issues.length > 0) throw new InvalidCommitteeAssignmentException(issues);
    return new CommitteeAssignment({ ...props });
  }

  get assignmentId() { return this.#props.assignmentId; }
  get tenderId() { return this.#props.tenderId; }
  get evaluatorId() { return this.#props.evaluatorId; }
  get status() { return this.#props.status; }
  /** Who created / removed the assignment (read-only; used by award conflict-of-interest checks). */
  get assignedBy() { return this.#props.assignedBy; }
  get removedBy() { return this.#props.removedBy; }
  get declaration() { return this.#props.declaration; }
  get evaluationDeadline(): Date | null { return this.#props.evaluationDeadline ? new Date(this.#props.evaluationDeadline) : null; }

  /** The member may take part in evaluation: Active, and has declared no conflict of interest. */
  get isCounted(): boolean {
    return this.#props.status === "Active" && this.#props.declaration !== null && !this.#props.declaration.hasConflict;
  }

  /** The member records their own declaration once. A conflict declaration disqualifies them for this tender. */
  declare(hasConflict: boolean, details: string, now: Date): void {
    if (this.#props.status !== "Active") throw new InvalidCommitteeAssignmentException(["the assignment has been removed"]);
    if (this.#props.declaration !== null) throw new InvalidCommitteeAssignmentException(["a declaration has already been recorded"]);
    if (typeof hasConflict !== "boolean") throw new InvalidCommitteeAssignmentException(["hasConflict must be true or false"]);
    if (typeof details !== "string" || details.length > CONFLICT_DETAILS_MAX_LENGTH) throw new InvalidCommitteeAssignmentException([`details must be at most ${CONFLICT_DETAILS_MAX_LENGTH} characters`]);
    if (hasConflict && details.trim() === "") throw new InvalidCommitteeAssignmentException(["details are required when a conflict is declared"]);
    this.#props = { ...this.#props, declaration: { hasConflict, details: details.trim(), declaredAt: now } };
  }

  /** Sets (or clears, with null) the evaluation deadline. A deadline in the past is refused; only an Active assignment can change. Returns whether anything changed. */
  setEvaluationDeadline(deadline: Date | null, now: Date): boolean {
    if (this.#props.status !== "Active") throw new InvalidCommitteeAssignmentException(["the assignment has been removed"]);
    if (deadline !== null && (!validDate(deadline) || deadline.getTime() <= now.getTime())) throw new InvalidCommitteeAssignmentException(["the evaluation deadline must be a future date"]);
    const before = this.#props.evaluationDeadline?.getTime() ?? null;
    if (before === (deadline?.getTime() ?? null)) return false;
    this.#props = { ...this.#props, evaluationDeadline: deadline ? new Date(deadline) : null };
    return true;
  }

  remove(removedBy: string, now: Date): void {
    if (this.#props.status === "Removed") throw new InvalidCommitteeAssignmentException(["the assignment is already removed"]);
    this.#props = { ...this.#props, status: "Removed", removedBy, removedAt: now };
  }

  toJSON() {
    const p = this.#props;
    return {
      assignmentId: p.assignmentId,
      tenderId: p.tenderId,
      evaluatorId: p.evaluatorId,
      assignedBy: p.assignedBy,
      assignedAt: p.assignedAt.toISOString(),
      status: p.status,
      removedBy: p.removedBy,
      removedAt: p.removedAt ? p.removedAt.toISOString() : null,
      evaluationDeadline: p.evaluationDeadline ? p.evaluationDeadline.toISOString() : null,
      declaration: p.declaration ? { hasConflict: p.declaration.hasConflict, details: p.declaration.details, declaredAt: p.declaration.declaredAt.toISOString() } : null,
    };
  }
}
