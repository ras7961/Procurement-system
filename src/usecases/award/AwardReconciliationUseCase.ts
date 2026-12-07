import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { generateId } from "@/shared/utilities/uuid";
import { AppError } from "@/entities/exceptions/AppError";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";
import type {
  AwardReconciliationRunnerInterface, ReconciliationFailure, ReconciliationRunSummary,
} from "@/interfaces/services/AwardReconciliationRunnerInterface";
import { completeReevaluationIfReportExists } from "@/usecases/evaluation/reevaluationRecovery";

const MAX_REPORTED_FAILURES = 50;
const RETURNED_PAGE = 100;

/**
 * Stage 6G: the work behind the scheduled award reconciliation. It REUSES the existing recovery code and adds no decision logic:
 *  1. DECISIONS (Stage 6C): for every award whose stored decision is not fully applied, `decisions.reconcile` rolls it forward (award
 *     update, then, for an approval, the tender). Before an APPROVAL is rolled forward, the award must still rest on the tender's CURRENT
 *     evaluation report; a superseded report fails closed (unrecoverable) and the tender is not awarded.
 *  2. REEVALUATIONS (Stage 6F): an Open reevaluation whose replacement report is already stored is marked Completed
 *     (completeReevaluationIfReportExists, idempotent).
 *  3. AWARD RESTART (Stage 6F): an award returned for reevaluation whose tender now has a newer report and no newer award gets its
 *     replacement award from the existing PrepareAwardUseCase (PendingApproval, awards nothing).
 * It never records a decision, approves, rejects, returns, edits or deletes anything that is history (decisions, reports, scores,
 * committee, authorities, affiliations) and never creates a contract. All writes are the conditional, idempotent writes the repositories
 * already use, so concurrent runs (several workers, a request-driven recovery at the same time) cannot duplicate or overwrite an effect:
 * the loser of any race finds the work done. That is why no distributed lock is used.
 *
 * ISOLATION AND RETRY: every record is handled on its own. A failure is classified and counted, then the run goes on with the rest.
 * A domain error (an AppError that is not a server error: missing or inconsistent source records) is UNRECOVERABLE and fails closed;
 * anything else (database trouble, timeouts, server errors) is RECOVERABLE and the next run tries again. Nothing is marked "done" on
 * failure, so retry needs no state of its own.
 */
export interface AwardRestartPort {
  prepare(tenderId: string): Promise<unknown>;
}

export class AwardReconciliationUseCase implements AwardReconciliationRunnerInterface {
  constructor(
    private readonly decisions: AwardDecisionRepositoryInterface,
    private readonly awards: AwardRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly reevaluations: ReevaluationRepositoryInterface,
    private readonly awardRestart: AwardRestartPort,
    private readonly now: () => Date = () => new Date(),
    private readonly newRunId: () => string = generateId,
    /** Stage 7: re-announces a recovered decision (idempotent: same key as the original request's event). Never throws. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {}

  async run(options: { limit?: number; shouldContinue?: () => boolean } = {}): Promise<ReconciliationRunSummary> {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 200), 1), 1000);
    const startedAt = this.now();
    const tally = { inspected: 0, decisionsCompleted: 0, reevaluationsCompleted: 0, awardsRestarted: 0, alreadyConsistent: 0, recoverable: 0, unrecoverable: 0, stoppedEarly: false };
    const failures: ReconciliationFailure[] = [];
    const proceed = () => {
      const ok = options.shouldContinue?.() ?? true;
      if (!ok) tally.stoppedEarly = true;
      return ok;
    };
    const fail = (failure: ReconciliationFailure) => {
      if (failure.recoverable) tally.recoverable += 1; else tally.unrecoverable += 1;
      if (failures.length < MAX_REPORTED_FAILURES) failures.push(failure);
    };
    /** Runs one step on one record; its error never escapes. */
    const guarded = async (kind: ReconciliationFailure["kind"], ids: { awardId?: string; tenderId?: string }, step: () => Promise<void>) => {
      tally.inspected += 1;
      try {
        await step();
      } catch (error) {
        fail({ kind, ...ids, ...classify(error) });
      }
    };

    // 1. Interrupted decisions.
    let candidates: string[] = [];
    try {
      candidates = await this.decisions.findReconciliationCandidates(limit);
    } catch (error) {
      fail({ kind: "decision", ...classify(error) });
    }
    for (const awardId of candidates) {
      if (!proceed()) break;
      await guarded("decision", { awardId }, async () => {
        const stale = await this.staleApproval(awardId);
        if (stale !== null) { fail({ kind: "decision", awardId, tenderId: stale, recoverable: false, code: "STALE_REPORT" }); return; }
        const result = await this.decisions.reconcile(awardId);
        if (!result.consistent) fail({ kind: "decision", awardId, recoverable: false, code: "DECISION_INCONSISTENT" });
        else {
          if (result.repaired.length > 0) tally.decisionsCompleted += 1;
          else tally.alreadyConsistent += 1;
          await this.#announceDecision(awardId);
        }
      });
    }

    // 2. Open reevaluations whose replacement report is already stored.
    let open: Awaited<ReturnType<ReevaluationRepositoryInterface["findOpen"]>> = [];
    try {
      open = proceed() ? await this.reevaluations.findOpen(limit) : [];
    } catch (error) {
      fail({ kind: "reevaluation", ...classify(error) });
    }
    for (const reevaluation of open) {
      if (!proceed()) break;
      await guarded("reevaluation", { awardId: reevaluation.awardId, tenderId: reevaluation.tenderId }, async () => {
        if (await completeReevaluationIfReportExists(this.reevaluations, this.reports, reevaluation.tenderId, this.now())) tally.reevaluationsCompleted += 1;
        else tally.alreadyConsistent += 1; // still legitimately open: the committee has not submitted its replacement report
      });
    }

    // 3. Returned awards whose replacement report exists but whose replacement award does not.
    for (let skip = 0; skip < limit && proceed(); skip += RETURNED_PAGE) {
      let page: Awaited<ReturnType<AwardRepositoryInterface["findAll"]>> = [];
      try {
        page = await this.awards.findAll({ status: "ReturnedForReevaluation", limit: Math.min(RETURNED_PAGE, limit - skip), skip });
      } catch (error) {
        fail({ kind: "award-restart", ...classify(error) });
      }
      for (const award of page) {
        if (!proceed()) break;
        await guarded("award-restart", { awardId: award.awardId, tenderId: award.tenderId }, async () => {
          const current = await this.reports.findByTenderId(award.tenderId);
          const latest = await this.awards.findByTenderId(award.tenderId);
          if (current === null || current.reportId === award.evaluationReportId || latest === null || latest.awardId !== award.awardId) { tally.alreadyConsistent += 1; return; }
          await this.awardRestart.prepare(award.tenderId);
          tally.awardsRestarted += 1;
        });
      }
      if (page.length < RETURNED_PAGE) break;
    }

    const completedAt = this.now();
    const reconciled = tally.decisionsCompleted + tally.reevaluationsCompleted + tally.awardsRestarted;
    return {
      runId: this.newRunId(), startedAt: startedAt.toISOString(), completedAt: completedAt.toISOString(), durationMs: Math.max(completedAt.getTime() - startedAt.getTime(), 0),
      skipped: false, stoppedEarly: tally.stoppedEarly, inspected: tally.inspected, reconciled, alreadyConsistent: tally.alreadyConsistent,
      failed: tally.recoverable + tally.unrecoverable, recoverableFailures: tally.recoverable, unrecoverableInconsistencies: tally.unrecoverable,
      decisionsCompleted: tally.decisionsCompleted, reevaluationsCompleted: tally.reevaluationsCompleted, awardsRestarted: tally.awardsRestarted, failures,
    };
  }

  /** The decision is stored and applied: make sure its event exists (a crash between the decision and the original announcement would have lost it). */
  async #announceDecision(awardId: string): Promise<void> {
    const [decision] = await this.decisions.findByAwardId(awardId);
    if (decision === undefined) return;
    const type = decision.decision === "Approved" ? "award.approved" : decision.decision === "Rejected" ? "award.rejected" : "award.returned";
    await this.events.record({ type, entityType: "award", entityId: awardId, references: { awardId, tenderId: decision.tenderId, decisionId: decision.decisionId }, actorUserId: decision.decidedBy, occurredAt: decision.decidedAt });
  }

  /** The tender id when this award's stored APPROVAL rests on a report that is no longer the tender's current one; otherwise null. */
  private async staleApproval(awardId: string): Promise<string | null> {
    const [decision] = await this.decisions.findByAwardId(awardId);
    if (decision === undefined || decision.decision !== "Approved") return null;
    const award = await this.awards.findById(awardId);
    if (award === null) return null; // reconcile() reports the missing award itself
    const current = await this.reports.findByTenderId(award.tenderId);
    return current === null || current.reportId !== award.evaluationReportId ? award.tenderId : null;
  }
}

/** Domain errors (4xx AppErrors) are inconsistencies a person must look at; everything else is treated as transient. */
function classify(error: unknown): { recoverable: boolean; code: string } {
  if (error instanceof AppError) return { recoverable: error.httpStatus >= 500, code: error.code };
  return { recoverable: true, code: "UNEXPECTED_ERROR" };
}
