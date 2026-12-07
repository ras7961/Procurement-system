import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { Award } from "@/entities/Award";
import { DuplicateAwardException } from "@/entities/exceptions";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { AwardPreparationTriggerInterface } from "@/interfaces/services/AwardPreparationTriggerInterface";
import { generateId } from "@/shared/utilities/uuid";
import { deriveAwardBasis, type AwardRuleDependencies } from "./awardRules";

/** Recorded as `createdBy` on awards the system prepares itself; it is not a user and holds no authority. */
export const AWARD_PREPARATION_ACTOR = "system:award-preparation";

/**
 * INTERNAL award preparation (Stage 6C). Prepares a PendingApproval award from a tender's submitted evaluation report using the
 * Stage 6B rules (deriveAwardBasis). It is not exposed over HTTP and takes no bid, supplier or user from any caller; the closed
 * AwardCreationPolicy (user-initiated creation) is untouched. It approves nothing and does not touch the tender.
 *
 * It is triggered by BidEvaluationUseCase.submitReport (AwardPreparationTriggerInterface). Because that must never fail a report, the
 * trigger method swallows failures and reports them to `onFailure`; an award can still be prepared later by calling `prepare`.
 * IDEMPOTENT: an existing award for the same report (any status) is returned unchanged, never replaced or reset. The repository's
 * unique indexes (one pending award per tender, one award per report) settle races.
 */
export class PrepareAwardUseCase implements AwardPreparationTriggerInterface {
  constructor(
    private readonly rules: AwardRuleDependencies,
    private readonly awards: AwardRepositoryInterface,
    private readonly onFailure: (error: unknown) => void = () => undefined,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    /** Stage 7: told when an award is waiting for a decision. Never throws, never changes the result. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {}

  async prepare(tenderId: string) {
    const { tender, report, bid, supplier } = await deriveAwardBasis(this.rules, tenderId);
    const existing = await this.awards.findByTenderId(tender.tenderId);
    // Stage 6F: an award that was RETURNED for reevaluation on an OLDER report does not block the replacement report. A NEW award is
    // created for the current report; the returned award and its decision stay untouched. Anything else is returned unchanged.
    if (existing !== null && !(existing.status === "ReturnedForReevaluation" && existing.evaluationReportId !== report.reportId)) {
      // Re-announcing a still-pending award is harmless (the event key is the award id) and heals an announcement lost to a crash.
      if (existing.status === "PendingApproval") await this.#announce(existing.awardId, existing.tenderId);
      return existing.toJSON();
    }
    // A replacement award must sort AFTER the returned one ("latest award of the tender"), even if the clock has not advanced.
    const clock = this.now();
    const createdAt = existing !== null && clock.getTime() <= existing.toProps().createdAt.getTime() ? new Date(existing.toProps().createdAt.getTime() + 1) : clock;
    try {
      const award = Award.create({
        awardId: this.newId(), tenderId: tender.tenderId, evaluationReportId: report.reportId, recommendedBidId: bid.bidId,
        selectedSupplierId: supplier.supplierId, createdBy: AWARD_PREPARATION_ACTOR, now: createdAt,
      });
      const stored = await this.awards.create(award);
      await this.#announce(stored.awardId, stored.tenderId);
      return stored.toJSON();
    } catch (error) {
      if (error instanceof DuplicateAwardException) {
        const raced = await this.awards.findByTenderId(tender.tenderId);
        if (raced !== null && raced.evaluationReportId === report.reportId) return raced.toJSON();
      }
      throw error;
    }
  }

  #announce(awardId: string, tenderId: string) {
    return this.events.record({ type: "award.pending_approval", entityType: "award", entityId: awardId, references: { awardId, tenderId }, actorUserId: null, occurredAt: this.now() });
  }

  async onEvaluationReportSubmitted(tenderId: string): Promise<void> {
    try {
      await this.prepare(tenderId);
    } catch (error) {
      this.onFailure(error);
    }
  }
}
