import { AccountInactiveException, AppError, AuthenticationRequiredException, UnauthorizedAccessException, WorkflowEventUnprocessableException } from "@/entities/exceptions";
import type { Permission } from "@/entities/RolePermissionMatrix";
import type { Tender } from "@/entities/Tender";
import type { WorkflowEvent } from "@/entities/WorkflowEvent";
import type { AwardApproverDirectoryInterface } from "@/interfaces/services/AwardApproverDirectoryInterface";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { ContractMilestoneRepositoryInterface, ContractRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { WorkInboxRepositoryInterface } from "@/interfaces/repositories/WorkInboxRepositoryInterface";
import type { RoleName } from "@/entities/Role";
import { MAX_WORK_ITEMS } from "@/entities/WorkInbox";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { buildDailyBriefing } from "./dailyBriefing";

const missing = (what: string) => new WorkflowEventUnprocessableException(`${what} no longer exists`);

/** Errors that mean "this user is not an eligible recipient" (as opposed to "the database failed"). */
function isIneligible(error: unknown): boolean {
  return error instanceof UnauthorizedAccessException || error instanceof AuthenticationRequiredException || error instanceof AccountInactiveException;
}

/**
 * Stage 7: decides WHO is notified about a workflow event. Recipients are resolved on the server from STORED records only: the event carries
 * identifiers, never user ids to notify. A notification is informational and grants nothing, so the rules below only decide who is told.
 *
 * Every candidate is checked again at processing time: the account must be Active and the CURRENT stored role must still hold the matching
 * read permission (a user who was suspended, deactivated or re-roled since the event is skipped, not failed). Committee members must still
 * be COUNTED on the tender (Active assignment, conflict-free declaration), so a removed member or one with a declared conflict is not told.
 * Award-approval officials must still hold valid authority and be conflict-free for the tender. The user who caused the event is not told
 * about their own action.
 *
 *   tender.published                  the tender's broker
 *   tender.closed                     the broker + counted committee members
 *   tender.cancelled                  the broker + counted committee members + suppliers with a live (not withdrawn) bid
 *   bid.submitted / bid.withdrawn     the broker of the bid's tender (never other suppliers)
 *   evaluation.report.* / reevaluation.initiated / award.returned   the broker + counted committee members
 *   award.pending_approval            the broker + officials who hold valid, conflict-free approval authority for the tender
 *   award.approved                    the broker + the selected supplier's user
 *   award.not_selected                every other supplier who bid on the awarded tender (never the selected one)
 *   award.rejected                    the broker
 *   contract.created                  the contract's broker + every Administrator (the contract is still a Draft: the supplier cannot see it yet)
 *   contract.activated/suspended/resumed/completed/terminated   the broker + every Administrator + the contract's supplier user
 *   committee.assigned / assignment_changed / deadline_approaching   the assigned member (Active assignment; need not have declared yet)
 *   committee.assignment_removed      the removed member (so they know)
 *   committee.collective_ready   the counted committee members
 *   milestone.upcoming / overdue      the broker + the supplier user, only while the contract is Active and the milestone not Completed
 * An event whose referenced records are gone is unprocessable (WorkflowEventUnprocessableException), not retried.
 */
export class NotificationRecipientResolver {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly tenders: TenderRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly awards: AwardRepositoryInterface,
    private readonly contracts: ContractRepositoryInterface,
    private readonly milestones: ContractMilestoneRepositoryInterface,
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly approvers: AwardApproverDirectoryInterface,
    /** Optional: lets contract notifications reach Administrators. When omitted, no Administrator recipient is added. */
    private readonly users?: UserRepositoryInterface,
    private readonly roles?: RoleRepositoryInterface,
    /** Optional: lets the daily briefing carry the account owner's real outstanding work. When omitted, the fixed template text is used. */
    private readonly workInbox?: WorkInboxRepositoryInterface,
  ) {}

  async resolve(event: WorkflowEvent): Promise<string[]> {
    const candidates = await this.#candidates(event);
    const recipients: string[] = [];
    for (const candidate of candidates) {
      // Account events are about the actor on purpose: the account owner is the one person who is told.
      const own = event.type === "account.login" || event.type === "account.daily_summary" || event.type === "account.password_changed";
      if ((candidate.userId === event.actorUserId && !own) || recipients.includes(candidate.userId)) continue;
      if (await this.#eligible(candidate)) recipients.push(candidate.userId);
    }
    return recipients;
  }

  async #tender(tenderId: string | undefined): Promise<Tender> {
    if (!tenderId) throw new WorkflowEventUnprocessableException("the event does not reference a tender");
    const tender = await this.tenders.findById(tenderId);
    if (tender === null) throw missing("the tender");
    return tender;
  }

  async #candidates(event: WorkflowEvent): Promise<Candidate[]> {
    const refs = event.references;
    switch (event.type) {
      case "tender.published":
        return [broker(await this.#tender(refs.tenderId))];
      case "tender.closed": {
        const tender = await this.#tender(refs.tenderId);
        return [broker(tender), ...(await this.#committee(tender.tenderId))];
      }
      case "tender.cancelled": {
        const tender = await this.#tender(refs.tenderId);
        const live = await this.bids.findByTenderId(tender.tenderId, { status: ["Submitted", "Under Evaluation", "Accepted"], limit: 500 });
        const suppliers: Candidate[] = [];
        for (const bid of live) {
          const supplier = await this.suppliers.findById(bid.supplierId);
          if (supplier !== null) suppliers.push({ userId: supplier.userId, permission: "bid:submit", role: "Supplier" });
        }
        return [broker(tender), ...(await this.#committee(tender.tenderId)), ...suppliers];
      }
      case "bid.submitted":
      case "bid.withdrawn": {
        if (!refs.bidId) throw new WorkflowEventUnprocessableException("the event does not reference a bid");
        const bid = await this.bids.findById(refs.bidId);
        if (bid === null) throw missing("the bid");
        return [broker(await this.#tender(bid.tenderId))];
      }
      case "evaluation.report.completed":
      case "evaluation.report.replaced":
      case "reevaluation.initiated":
      case "award.returned": {
        const tender = await this.#tender(refs.tenderId);
        return [broker(tender), ...(await this.#committee(tender.tenderId))];
      }
      case "award.pending_approval": {
        const tender = await this.#tender(refs.tenderId);
        return [broker(tender), ...(await this.#officials(tender))];
      }
      case "award.approved": {
        if (!refs.awardId) throw new WorkflowEventUnprocessableException("the event does not reference an award");
        const award = await this.awards.findById(refs.awardId);
        if (award === null) throw missing("the award");
        const tender = await this.#tender(award.tenderId);
        const supplier = await this.suppliers.findById(award.selectedSupplierId);
        return [broker(tender), ...(supplier === null ? [] : [{ userId: supplier.userId, permission: "bid:submit" as Permission, role: "Supplier" }])];
      }
      case "award.not_selected": {
        if (!refs.awardId) throw new WorkflowEventUnprocessableException("the event does not reference an award");
        const award = await this.awards.findById(refs.awardId);
        if (award === null) throw missing("the award");
        const tender = await this.#tender(award.tenderId);
        // Everyone who bid on the tender EXCEPT the selected supplier; a withdrawn bid is not part of the result.
        const suppliers: Candidate[] = [];
        for (const bid of await this.bids.findByTenderId(tender.tenderId, { limit: 500 })) {
          if (bid.status === "Withdrawn" || bid.supplierId === award.selectedSupplierId) continue;
          const supplier = await this.suppliers.findById(bid.supplierId);
          if (supplier !== null) suppliers.push({ userId: supplier.userId, permission: "bid:submit", role: "Supplier" });
        }
        return suppliers;
      }
      case "award.rejected":
        return [broker(await this.#tender(refs.tenderId))];
      case "contract.created": {
        const contract = await this.#contract(refs.contractId);
        return [{ userId: contract.brokerId, permission: "contract:manage", role: "Procurement Broker" }, ...(await this.#admins())];
      }
      case "contract.activated":
      case "contract.suspended":
      case "contract.resumed":
      case "contract.completed":
      case "contract.terminated": {
        const contract = await this.#contract(refs.contractId);
        return [...(await this.#contractParties(contract)), ...(await this.#admins())];
      }
      case "committee.assigned":
      case "committee.assignment_changed":
      case "committee.deadline_approaching": {
        const assignment = await this.#assignment(refs.assignmentId);
        // Not "counted": a newly assigned member has not declared yet and must still be told. Only an Active assignment is told.
        return assignment.status === "Active" ? [committeeMember(assignment.evaluatorId)] : [];
      }
      case "committee.assignment_removed": {
        const assignment = await this.#assignment(refs.assignmentId);
        return [committeeMember(assignment.evaluatorId)]; // the removed member is told; the record stays as history
      }
      case "account.login": // retired type: kept so an old pending outbox row can still drain
      case "account.daily_summary":
      case "account.password_changed":
        return [{ userId: event.entityId, permission: null, role: null }]; // the account owner only; the account must still be Active
      case "committee.collective_ready":
        return this.#committee((await this.#tender(refs.tenderId)).tenderId);
      case "milestone.upcoming":
      case "milestone.overdue": {
        if (!refs.milestoneId) throw new WorkflowEventUnprocessableException("the event does not reference a milestone");
        const milestone = await this.milestones.findById(refs.milestoneId);
        if (milestone === null) throw missing("the milestone");
        const contract = await this.#contract(milestone.contractId);
        if (milestone.status === "Completed" || contract.status !== "Active") return []; // settled since the reminder was recorded: nothing to remind about
        return this.#contractParties(contract);
      }
    }
  }

  async #assignment(assignmentId: string | undefined) {
    if (!assignmentId) throw new WorkflowEventUnprocessableException("the event does not reference an assignment");
    const assignment = await this.assignments.findById(assignmentId);
    if (assignment === null) throw missing("the assignment");
    return assignment;
  }

  /** Extra, non-restricted detail for a committee notification: the evaluation deadline from the STORED assignment (never from the event). */
  async describe(event: WorkflowEvent): Promise<string> {
    if (event.type === "account.daily_summary") return this.#briefing(event);
    if (event.type !== "committee.assigned" && event.type !== "committee.assignment_changed" && event.type !== "committee.deadline_approaching") return "";
    const assignment = event.references.assignmentId ? await this.assignments.findById(event.references.assignmentId) : null;
    const deadline = assignment?.evaluationDeadline ?? null;
    return deadline === null ? "" : ` Deadline: ${deadline.toISOString().slice(0, 10)}.`;
  }

  /** The daily briefing is computed from the owner's own outstanding work; without the inbox wired it falls back to the fixed template text. */
  async #briefing(event: WorkflowEvent): Promise<string> {
    if (!this.workInbox) return "";
    try {
      const granted = await this.authorization.execute({ userId: event.entityId, permission: "tender:read" });
      const snapshot = await this.workInbox.inbox({ userId: event.entityId, roleName: granted.user.roleName as RoleName }, event.occurredAt, MAX_WORK_ITEMS);
      return buildDailyBriefing(snapshot, event.occurredAt);
    } catch {
      return "";
    }
  }

  async #contract(contractId: string | undefined) {
    if (!contractId) throw new WorkflowEventUnprocessableException("the event does not reference a contract");
    const contract = await this.contracts.findById(contractId);
    if (contract === null) throw missing("the contract");
    return contract;
  }

  async #contractParties(contract: { brokerId: string; supplierId: string }): Promise<Candidate[]> {
    const supplier = await this.suppliers.findById(contract.supplierId);
    return [{ userId: contract.brokerId, permission: "contract:manage", role: "Procurement Broker" }, ...(supplier === null ? [] : [{ userId: supplier.userId, permission: "contract:read" as Permission, role: "Supplier" }])];
  }

  async #committee(tenderId: string): Promise<Candidate[]> {
    return (await this.assignments.findByTenderId(tenderId)).filter((a) => a.isCounted).map((a) => ({ userId: a.evaluatorId, permission: "evaluation:read" as Permission, role: "Evaluation Committee" }));
  }

  async #officials(tender: Tender): Promise<Candidate[]> {
    return (await this.approvers.findEligibleApproverIds(tender)).map((userId) => ({ userId, permission: null, role: null }));
  }

  /** Every Active Administrator, so the administrator side is told about contract milestones of state. Skips quietly when the repositories are not wired. */
  async #admins(): Promise<Candidate[]> {
    if (!this.users || !this.roles) return [];
    const adminRole = await this.roles.findByName("Administrator");
    if (adminRole === null) return [];
    return (await this.users.findAll())
      .filter((user) => user.roleId === adminRole.roleId && user.isActive())
      .map((user) => ({ userId: user.userId, permission: null, role: null }));
  }

  /** The user must still exist, be Active, and (for a role-based recipient) hold the permission through their CURRENT stored role. */
  async #eligible(candidate: Candidate): Promise<boolean> {
    try {
      if (candidate.permission === null) {
        // An approval official: authority and conflicts were verified above; here only the account status is rechecked via any read grant of their role.
        return await this.#active(candidate.userId);
      }
      const granted = await this.authorization.execute({ userId: candidate.userId, permission: candidate.permission });
      return candidate.role === null || granted.user.roleName === candidate.role || granted.user.roleName === "Administrator";
    } catch (error) {
      if (error instanceof AppError && isIneligible(error)) return false;
      throw error;
    }
  }

  async #active(userId: string): Promise<boolean> {
    try {
      await this.authorization.execute({ userId, permission: "tender:read" }); // every approved role holds it (restricted or not): this only confirms an Active account
      return true;
    } catch (error) {
      if (isIneligible(error)) return false;
      throw error;
    }
  }
}

interface Candidate { userId: string; permission: Permission | null; role: string | null }
const committeeMember = (userId: string): Candidate => ({ userId, permission: "evaluation:read", role: "Evaluation Committee" });
const broker = (tender: Tender): Candidate => ({ userId: tender.brokerId, permission: "tender:read", role: "Procurement Broker" });
