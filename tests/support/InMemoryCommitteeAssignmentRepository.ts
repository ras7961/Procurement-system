import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { CommitteeAssignmentNotFoundException, DuplicateCommitteeAssignmentException, InvalidCommitteeAssignmentException } from "@/entities/exceptions";
import type { AssignmentWriteCondition, CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";

const copy = (a: CommitteeAssignment) => {
  const j = a.toJSON();
  return CommitteeAssignment.restore({
    ...j,
    assignedAt: new Date(j.assignedAt),
    removedAt: j.removedAt ? new Date(j.removedAt) : null,
    evaluationDeadline: j.evaluationDeadline ? new Date(j.evaluationDeadline) : null,
    declaration: j.declaration ? { ...j.declaration, declaredAt: new Date(j.declaration.declaredAt) } : null,
  });
};

export class InMemoryCommitteeAssignmentRepository implements CommitteeAssignmentRepositoryInterface {
  private readonly rows = new Map<string, CommitteeAssignment>();
  async create(a: CommitteeAssignment) {
    // No await between the check and the write: like a unique index, the pair is claimed atomically.
    if ([...this.rows.values()].some((r) => r.tenderId === a.tenderId && r.evaluatorId === a.evaluatorId)) throw new DuplicateCommitteeAssignmentException();
    this.rows.set(a.assignmentId, copy(a));
    return copy(a);
  }
  async findById(assignmentId: string) {
    const found = this.rows.get(assignmentId);
    return found ? copy(found) : null;
  }
  async findActiveWithDeadlineBetween(from: Date, to: Date, limit: number) {
    return [...this.rows.values()]
      .filter((r) => r.status === "Active" && r.evaluationDeadline !== null && r.evaluationDeadline >= from && r.evaluationDeadline <= to)
      .sort((x, y) => x.evaluationDeadline!.getTime() - y.evaluationDeadline!.getTime())
      .slice(0, limit)
      .map(copy);
  }
  async findByTenderAndEvaluator(tenderId: string, evaluatorId: string) {
    const found = [...this.rows.values()].find((r) => r.tenderId === tenderId && r.evaluatorId === evaluatorId);
    return found ? copy(found) : null;
  }
  async findByTenderId(tenderId: string) {
    return [...this.rows.values()].filter((r) => r.tenderId === tenderId).map(copy).sort((x, y) => x.toJSON().assignedAt.localeCompare(y.toJSON().assignedAt) || x.assignmentId.localeCompare(y.assignmentId));
  }
  async findByEvaluatorId(evaluatorId: string) {
    return [...this.rows.values()].filter((r) => r.evaluatorId === evaluatorId).map(copy).sort((x, y) => y.toJSON().assignedAt.localeCompare(x.toJSON().assignedAt));
  }
  async update(a: CommitteeAssignment, c: AssignmentWriteCondition = {}) {
    const stored = this.rows.get(a.assignmentId);
    if (!stored) throw new CommitteeAssignmentNotFoundException();
    if ((c.expectedStatus !== undefined && stored.status !== c.expectedStatus) || (c.expectedDeclared !== undefined && (stored.declaration !== null) !== c.expectedDeclared)) {
      throw new InvalidCommitteeAssignmentException(["the assignment was changed by another request"]);
    }
    this.rows.set(a.assignmentId, copy(a));
    return copy(a);
  }
}
