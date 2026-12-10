import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { AwardDecision } from "@/entities/AwardDecision";
import { Award, type AwardDecisionType } from "@/entities/Award";
import {
  AwardInconsistentException, AwardNotFoundException, InvalidAwardStatusException, InvalidTenderStatusException,
  UnauthorizedAccessException,
} from "@/entities/exceptions";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import { AppError } from "@/entities/exceptions/AppError";
import type { AwardConflictValidator, ConflictCheck } from "./AwardConflictValidator";
import { verifyRecommendation, type AwardRuleDependencies } from "./awardRules";
import type { ValidateAwardApprovalAuthorityUseCase } from "./ValidateAwardApprovalAuthorityUseCase";

/**
 * The formal HUMAN decision on an award (Stage 6C): approve, reject, or return for reevaluation. This is the ONLY use case that can
 * lead to a tender becoming Awarded, and only through AwardDecisionRepositoryInterface.record(). AI is not involved anywhere here.
 *
 * INPUT is the authenticated user id (from the session, never the request body), the award id and a justification. The decision-maker
 * and the timestamp are generated here; the bid and supplier cannot be supplied or changed (they come from the stored award).
 *
 * ORDER (fail closed at each step):
 *   1. the actor exists and is Active; the award id and justification are well formed;
 *   2. the award and its tender are loaded (an unknown award is "not found");
 *   3. the actor must hold a valid Stage 6A authority for THIS tender (ValidateAwardApprovalAuthorityUseCase). This runs BEFORE the
 *      award's state is revealed, so a caller without authority learns nothing about it. (The brief lists "confirm PendingApproval"
 *      first; this order is a deliberate, stricter variation, and the state check follows immediately.)
 *   4. the award is PendingApproval (a terminal decision is never overwritten) and the tender is still Closed;
 *   5. separation of duties (see below);
 *   6. the award references are consistent with the tender; for an APPROVAL the recommendation is re-verified with the Stage 6B rules
 *      (report, ranking, bid, supplier) and must match the award's stored report, bid and supplier exactly;
 *   7. persistence with a version-conditional write (the repository also moves the tender to Awarded for an approval).
 *
 * SEPARATION OF DUTIES and CONFLICT OF INTEREST (Stage 6E) are decided in ONE place, AwardConflictValidator, for approve, reject and return alike
 * (see its header for the exact rules: tender broker, evaluation participants, setup/assignment participants, bidder affiliation incl.
 * withdrawn bidders). It runs against persisted records, fails closed, and is run TWICE: at step 5 and again immediately before the
 * write together with the authority check, so a conflict or revocation that appears mid-request still stops the decision. (A change in
 * the instant between that last check and the write cannot be excluded without a transaction across collections: documented limitation.)
 * An Administrator or Broker has NO automatic authority: only a Stage 6A assignment grants it. user:manage and evaluation:read are not used.
 *
 * AUDIT: through the optional `audit` callback (wired to the application logger) every attempt reports who (the session user), which award,
 * which decision, and the outcome: recorded, or refused with the error code and, for conflicts, the category and the checks applied.
 * No supplier, bid, justification text or other sensitive content is included.
 */
/** What an audit line contains (never a supplier, bid, justification or any secret). */
export interface AwardDecisionAuditEvent {
  outcome: "recorded" | "refused";
  decision: AwardDecisionType;
  actorId: string | null;
  awardId: string;
  tenderId?: string;
  code?: string;
  reason?: string;
  checksApplied?: readonly ConflictCheck[];
}

export class DecideAwardUseCase {
  constructor(
    private readonly rules: AwardRuleDependencies,
    private readonly awards: AwardRepositoryInterface,
    private readonly decisions: AwardDecisionRepositoryInterface,
    private readonly conflicts: AwardConflictValidator,
    private readonly validateAuthority: ValidateAwardApprovalAuthorityUseCase,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    private readonly audit: (event: AwardDecisionAuditEvent) => void = () => undefined,
    /** Stage 7: told AFTER the decision was recorded. Never throws, never changes the decision's outcome. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {}

  approve(input: { actingUserId: string; awardId: string; justification: string }) { return this.decide("Approved", input); }
  reject(input: { actingUserId: string; awardId: string; justification: string }) { return this.decide("Rejected", input); }
  returnForReevaluation(input: { actingUserId: string; awardId: string; justification: string }) { return this.decide("ReturnedForReevaluation", input); }

  async decide(decision: AwardDecisionType, input: { actingUserId: string; awardId: string; justification: string }) {
    const trace: { tenderId?: string; checks?: readonly ConflictCheck[] } = {};
    const who = typeof input?.actingUserId === "string" && input.actingUserId !== "" ? input.actingUserId : null;
    const awardRef = typeof input?.awardId === "string" ? input.awardId.slice(0, 100) : "";
    try {
      const result = await this.#decide(decision, input, trace);
      this.#emit({ outcome: "recorded", decision, actorId: who, awardId: awardRef, tenderId: trace.tenderId, checksApplied: trace.checks });
      return result;
    } catch (error) {
      const details = error instanceof AppError ? (error.details as { reason?: unknown } | undefined) : undefined;
      this.#emit({ outcome: "refused", decision, actorId: who, awardId: awardRef, tenderId: trace.tenderId, code: error instanceof AppError ? error.code : "UNEXPECTED_ERROR", reason: typeof details?.reason === "string" ? details.reason : undefined, checksApplied: trace.checks });
      throw error;
    }
  }

  #emit(event: AwardDecisionAuditEvent): void {
    try { this.audit(event); } catch { /* auditing must never change a decision's outcome */ }
  }

  async #decide(decision: AwardDecisionType, input: { actingUserId: string; awardId: string; justification: string }, trace: { tenderId?: string; checks?: readonly ConflictCheck[] }) {
    const actor = await this.requireActor(input?.actingUserId);
    if (typeof input.awardId !== "string" || !/^\S{1,100}$/.test(input.awardId)) throw new AwardNotFoundException();

    let award = await this.awards.findById(input.awardId);
    if (award === null) throw new AwardNotFoundException();
    const tender = await this.rules.tenders.findById(award.tenderId);
    if (tender === null) throw new AwardInconsistentException("the award's tender does not exist");

    await this.validateAuthority.execute({ userId: actor, tenderId: tender.tenderId });
    trace.tenderId = tender.tenderId; // only after authority: nothing about a tender is traced for a caller without authority

    // An earlier decision may have been interrupted (standalone MongoDB). Finish it first, so the state below is the real one.
    const reconciled = await this.decisions.reconcile(award.awardId);
    if (reconciled.repaired.length > 0) {
      const fresh = await this.awards.findById(award.awardId);
      if (fresh === null) throw new AwardNotFoundException();
      award = fresh;
    }
    if (award.status !== "PendingApproval") throw new InvalidAwardStatusException(award.status, "decide on this award");
    if (tender.status !== "Closed") throw new InvalidTenderStatusException(tender.status, "decide on an award");
    trace.checks = await this.conflicts.assertNoConflict(actor, tender);
    if (award.tenderId !== tender.tenderId) throw new AwardInconsistentException("the award does not belong to this tender");

    if (decision === "Approved") {
      const basis = await verifyRecommendation(this.rules, tender);
      if (basis.report.reportId !== award.evaluationReportId || basis.bid.bidId !== award.recommendedBidId || basis.supplier.supplierId !== award.selectedSupplierId) {
        throw new AwardInconsistentException("the award no longer matches the evaluation report, bid and supplier");
      }
    }

    // Last look before the write: authority still valid and no conflict, on freshly read records.
    await this.validateAuthority.execute({ userId: actor, tenderId: tender.tenderId });
    trace.checks = await this.conflicts.assertNoConflict(actor, tender);

    const now = this.now();
    const before = Award.restore(award.toProps());
    const record = AwardDecision.record({ decisionId: this.newId(), awardBefore: before, decision, decidedBy: actor, now, justification: input.justification });
    award.applyDecision(decision, now);
    const outcome = await this.decisions.record({ award, expectedVersion: before.version, decision: record, awardTender: decision === "Approved" });
    const type = decision === "Approved" ? "award.approved" : decision === "Rejected" ? "award.rejected" : "award.returned";
    await this.events.record({ type, entityType: "award", entityId: award.awardId, references: { awardId: award.awardId, tenderId: tender.tenderId, decisionId: record.decisionId }, actorUserId: actor, occurredAt: now });
    // An approval also tells every OTHER bidder that their bid was not selected (the selected supplier hears the award.approved event instead).
    if (decision === "Approved") {
      await this.events.record({ type: "award.not_selected", entityType: "award", entityId: award.awardId, references: { awardId: award.awardId, tenderId: tender.tenderId }, actorUserId: actor, occurredAt: now });
    }
    return { award: outcome.award.toJSON(), decision: outcome.decision.toJSON(), tenderAwarded: outcome.tenderAwarded };
  }

  private async requireActor(actingUserId: unknown): Promise<string> {
    if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
    const user = await this.rules.users.findById(actingUserId);
    if (user === null || !user.isActive()) throw new UnauthorizedAccessException();
    return user.userId;
  }
}
