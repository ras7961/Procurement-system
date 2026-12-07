import type { AssignmentStatus, CommitteeAssignment } from "@/entities/CommitteeAssignment";

/**
 * Write condition: the stored record must still look the way the caller read it, so two requests (two declarations, a removal
 * racing a declaration) cannot both win. A failed condition throws InvalidCommitteeAssignmentException.
 */
export interface AssignmentWriteCondition {
  expectedStatus?: AssignmentStatus;
  /** true: the record must already have a declaration; false: it must not have one yet. */
  expectedDeclared?: boolean;
}

/**
 * interfaces.CommitteeAssignmentRepositoryInterface (NOT in the ODD: needed by the approved committee-assignment decision).
 * Records are never deleted (assignment history is preserved). create() throws DuplicateCommitteeAssignmentException for a second
 * record of the same evaluator on the same tender, even under concurrent requests (unique (tenderId, evaluatorId) index).
 * Lists return every record of the tender (Active and Removed), oldest assignment first.
 */
export interface CommitteeAssignmentRepositoryInterface {
  create(assignment: CommitteeAssignment): Promise<CommitteeAssignment>;
  findById(assignmentId: string): Promise<CommitteeAssignment | null>;
  /** Stage 10.3A. Active assignments whose evaluation deadline falls in [from, to], soonest first (deadline reminders). */
  findActiveWithDeadlineBetween(from: Date, to: Date, limit: number): Promise<CommitteeAssignment[]>;
  findByTenderAndEvaluator(tenderId: string, evaluatorId: string): Promise<CommitteeAssignment | null>;
  findByTenderId(tenderId: string): Promise<CommitteeAssignment[]>;
  /** Every record (any status) of one evaluator, newest first: the member's own workload view. */
  findByEvaluatorId(evaluatorId: string): Promise<CommitteeAssignment[]>;
  update(assignment: CommitteeAssignment, condition?: AssignmentWriteCondition): Promise<CommitteeAssignment>;
}
