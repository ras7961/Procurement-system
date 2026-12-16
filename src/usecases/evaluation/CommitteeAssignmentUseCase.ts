import { CommitteeAssignment, MIN_COMMITTEE_MEMBERS } from "@/entities/CommitteeAssignment";
import {
  CommitteeAssignmentNotFoundException,
  EvaluationPreconditionException,
  InvalidCommitteeAssignmentException,
  TenderNotFoundException,
  UnauthorizedAccessException,
  UnauthorizedEvaluatorException,
} from "@/entities/exceptions";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { generateId } from "@/shared/utilities/uuid";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

/**
 * Tender-specific Evaluation Committee assignment (approved Stage 3 decision 1). NOT an ODD use case.
 *
 * Permissions (the matrix is unchanged, no permission was added):
 *   assign / remove   `user:manage`, which only the Administrator holds. This is the closest existing Administrator-only permission;
 *                     using it is a DECISION TO CONFIRM (a dedicated assignment permission would need a matrix change).
 *   list              `evaluation:read`: Administrator, or the Procurement Broker who owns the tender.
 *   declare           `evaluation:manage` (Evaluation Committee only): a member records their OWN conflict-of-interest declaration.
 * Only an Active user whose stored role is Evaluation Committee can be assigned. A tender needs at least three counted members
 * (Active + declared no conflict) before any evaluation starts: that minimum is enforced when evaluating, not when assigning, so
 * the Administrator can build the committee step by step. Removal marks the record Removed; nothing is deleted.
 * Assignments can be changed only while the tender is Draft, Published or Closed and before the committee has submitted its report.
 */
export interface AssignmentInput {
  actingUserId: string;
  tenderId: string;
  evaluatorId: string;
}

export interface AssignMemberInput {
  actingUserId: string;
  tenderId: string;
  evaluatorEmail?: string;
  evaluatorId?: string;
}

const ASSIGNABLE_TENDER_STATUSES = ["Draft", "Published", "Closed"];

export class CommitteeAssignmentUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly clock: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {}

  async assignMember(input: AssignMemberInput) {
    const admin = await this.requireAdministrator(input?.actingUserId);
    const tender = await this.requireChangeableTender(input.tenderId);
    const email = typeof input.evaluatorEmail === "string" ? input.evaluatorEmail.trim() : "";
    if (email === "" && input.evaluatorId === undefined) throw new InvalidCommitteeAssignmentException(["the evaluator email is required"]);

    const user = email !== ""
      ? await this.users.findByEmail(this.requireEmail(email))
      : await this.users.findById(this.requireId(input.evaluatorId, "evaluatorId"));
    const role = user ? await this.roles.findById(user.roleId) : null;
    if (user === null || role === null) throw new InvalidCommitteeAssignmentException([email !== "" ? "no user was found for that email" : "the user does not exist"]);
    if (role.roleName !== "Evaluation Committee") throw new InvalidCommitteeAssignmentException(["only Evaluation Committee users can be assigned"]);
    if (user.status !== "Active") throw new InvalidCommitteeAssignmentException(["only an Active user can be assigned"]);

    const created = await this.assignments.create(
      CommitteeAssignment.assign({ assignmentId: this.newId(), tenderId: tender.tenderId, evaluatorId: user.userId, assignedBy: admin.userId, now: this.clock() }),
    );
    await this.#record("committee.assigned", created.assignmentId, created.tenderId, admin.userId);
    return created.toJSON();
  }

  /** Administrator only (`user:manage`): sets or clears the member's evaluation deadline. The member is notified when it changes. */
  async setEvaluationDeadline(input: AssignmentInput & { deadline: string | null }) {
    const admin = await this.requireAdministrator(input?.actingUserId);
    const tender = await this.requireChangeableTender(input.tenderId);
    const existing = await this.assignments.findByTenderAndEvaluator(tender.tenderId, this.requireId(input.evaluatorId, "evaluatorId"));
    if (existing === null) throw new CommitteeAssignmentNotFoundException();
    let deadline: Date | null = null;
    if (input.deadline !== null) {
      deadline = typeof input.deadline === "string" ? new Date(input.deadline) : new Date(Number.NaN);
      if (Number.isNaN(deadline.getTime())) throw new InvalidCommitteeAssignmentException(["deadline must be a valid date"]);
    }
    if (!existing.setEvaluationDeadline(deadline, this.clock())) return existing.toJSON();
    const saved = await this.assignments.update(existing, { expectedStatus: "Active" });
    await this.#record("committee.assignment_changed", saved.assignmentId, saved.tenderId, admin.userId, saved.evaluationDeadline?.toISOString() ?? "cleared");
    return saved.toJSON();
  }

  async removeMember(input: AssignmentInput) {
    const admin = await this.requireAdministrator(input?.actingUserId);
    const tender = await this.requireChangeableTender(input.tenderId);
    const existing = await this.assignments.findByTenderAndEvaluator(tender.tenderId, this.requireId(input.evaluatorId, "evaluatorId"));
    if (existing === null) throw new CommitteeAssignmentNotFoundException();
    existing.remove(admin.userId, this.clock());
    const removed = await this.assignments.update(existing, { expectedStatus: "Active" });
    await this.#record("committee.assignment_removed", removed.assignmentId, removed.tenderId, admin.userId);
    return removed.toJSON();
  }

  /** All records of the tender (Removed ones included, for audit) and how many members currently count. */
  async listMembers(input: { actingUserId: string; tenderId: string }) {
    const caller = await this.authorization.execute({ userId: input?.actingUserId, permission: "evaluation:read" });
    const { userId, roleName } = caller.user;
    if (roleName !== "Administrator" && roleName !== "Procurement Broker") throw new UnauthorizedAccessException();
    const tender = await this.tenders.findById(this.requireId(input.tenderId, "tenderId"));
    if (tender === null || (roleName === "Procurement Broker" && tender.brokerId !== userId)) throw new TenderNotFoundException();
    const records = await this.assignments.findByTenderId(tender.tenderId);
    return { assignments: records.map((r) => r.toJSON()), countedMembers: records.filter((r) => r.isCounted).length, requiredMembers: MIN_COMMITTEE_MEMBERS };
  }

  /** The Evaluation Committee member's own active assignments with a tender summary (read-only; uses evaluation:read, no new permission). */
  async listMyAssignments(input: { actingUserId: string }) {
    const caller = await this.authorization.execute({ userId: input?.actingUserId, permission: "evaluation:read" });
    if (caller.user.roleName !== "Evaluation Committee") throw new UnauthorizedAccessException();
    const mine = (await this.assignments.findByEvaluatorId(caller.user.userId)).filter((a) => a.status === "Active");
    const rows = [];
    for (const a of mine) {
      const t = await this.tenders.findById(a.tenderId);
      if (t === null) continue;
      rows.push({ ...a.toJSON(), tender: { tenderId: t.tenderId, title: t.title, status: t.status, submissionDeadline: t.submissionDeadline.toISOString() } });
    }
    return { assignments: rows };
  }

  /** The member's own conflict-of-interest declaration (recorded once). */
  async declareConflictOfInterest(input: { actingUserId: string; tenderId: string; hasConflict: boolean; details?: string }) {
    const caller = await this.authorization.execute({ userId: input?.actingUserId, permission: "evaluation:manage" });
    if (caller.user.roleName !== "Evaluation Committee") throw new UnauthorizedAccessException();
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const assignment = await this.assignments.findByTenderAndEvaluator(tenderId, caller.user.userId);
    if (assignment === null || assignment.status !== "Active") throw new UnauthorizedEvaluatorException();
    if ((await this.reports.findByTenderId(tenderId)) !== null) throw new EvaluationPreconditionException("the committee has already submitted its report");
    assignment.declare(input.hasConflict, input.details ?? "", this.clock());
    return (await this.assignments.update(assignment, { expectedStatus: "Active", expectedDeclared: false })).toJSON();
  }

  /** Reports a committed step to the outbox (never throws; idempotent by assignment and, for changes, by the new deadline). */
  async #record(type: "committee.assigned" | "committee.assignment_changed" | "committee.assignment_removed", assignmentId: string, tenderId: string, actorUserId: string, discriminator?: string) {
    await this.events.record({ type, entityType: "committee_assignment", entityId: assignmentId, references: { assignmentId, tenderId }, actorUserId, occurredAt: this.clock(), ...(discriminator ? { discriminator } : {}) });
  }

  private async requireAdministrator(actingUserId: string) {
    const granted = await this.authorization.execute({ userId: actingUserId, permission: "user:manage" });
    if (granted.user.roleName !== "Administrator") throw new UnauthorizedAccessException();
    return granted.user;
  }

  private async requireChangeableTender(tenderIdInput: string) {
    const tender = await this.tenders.findById(this.requireId(tenderIdInput, "tenderId"));
    if (tender === null) throw new TenderNotFoundException();
    if (!ASSIGNABLE_TENDER_STATUSES.includes(tender.status)) throw new EvaluationPreconditionException(`committee assignments cannot change while the tender is ${tender.status}`);
    if ((await this.reports.findByTenderId(tender.tenderId)) !== null) throw new EvaluationPreconditionException("the committee has already submitted its report");
    return tender;
  }

  private requireId(value: unknown, field: string): string {
    if (typeof value !== "string" || !/^\S{1,100}$/.test(value)) throw new InvalidCommitteeAssignmentException([`${field} is required (1 to 100 characters, no spaces)`]);
    return value;
  }

  private requireEmail(value: string): string {
    const email = value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InvalidCommitteeAssignmentException(["the evaluator email is not valid"]);
    return email;
  }
}
