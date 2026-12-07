import type { Award } from "@/entities/Award";
import type { AwardDecision } from "@/entities/AwardDecision";

/**
 * Persists an award decision TOGETHER with its effects (Stage 6C). This is the only code path that may set a tender to Awarded.
 *
 * record(): `award` is the award already moved to its decision status (version + 1) and `expectedVersion` the version that was read.
 *
 *  A. WITH transactions (replica set / mongos): one transaction does (1) insert the decision, (2) update the award, only if it is still
 *     PendingApproval at `expectedVersion`, (3) for an approval, move the tender Closed -> Awarded. All or nothing. `atomic` is true.
 *
 *  B. WITHOUT transactions (standalone MongoDB), DECISION-FIRST ordering (`atomic` is false, and is not claimed to be):
 *     (1) the decision record is inserted FIRST. Its unique `awardId` makes it an exclusive claim: only one decision can ever exist for
 *         an award, so two deciders cannot both proceed. The record holds everything needed to finish the job (decision, award
 *         version before/after, time);
 *     (2) the award is updated, conditional on PendingApproval at the recorded version (idempotent);
 *     (3) for an approval, the tender is updated Closed -> Awarded (idempotent).
 *     A crash or failure after (1) leaves a decision whose effects are not fully applied. That state is never ambiguous and never
 *     inconsistent in the dangerous direction: there is no decided award without a decision record, and the tender is Awarded only
 *     after the award is Approved. reconcile() rolls such a decision FORWARD to completion; DecideAwardUseCase and record() call it
 *     automatically before acting on an award, and reconcileAll() is a sweep. Failures after (1) raise AwardApprovalIncompleteException.
 *
 * reconcile(awardId): finishes whatever is missing for the award's single decision (award update, then, for an approval, the tender),
 *   conditional and idempotent, safe to run concurrently and repeatedly. It never invents a decision and never awards a tender without
 *   an Approved award that has an Approved decision. Reports `consistent: false` with an `issue` for states it must not repair
 *   (for example an approved award whose tender is no longer Closed).
 * The decision history is append-only: nothing is updated or deleted.
 */
export interface AwardDecisionOutcome {
  award: Award;
  decision: AwardDecision;
  tenderAwarded: boolean;
  atomic: boolean;
}
export interface AwardReconciliation {
  awardId: string;
  /** Which effects this call had to apply. Empty when everything was already in place. */
  repaired: Array<"award" | "tender">;
  consistent: boolean;
  issue?: string;
}
export interface AwardDecisionRepositoryInterface {
  record(input: { award: Award; expectedVersion: number; decision: AwardDecision; awardTender: boolean }): Promise<AwardDecisionOutcome>;
  reconcile(awardId: string): Promise<AwardReconciliation>;
  /**
   * Ids of awards whose recorded decision may NOT be fully applied (Stage 6G), at most `limit` (default 200), each at most once:
   *   - PendingApproval awards that already have a decision record (the award update was interrupted), and
   *   - Approved awards whose tender is still Closed (the tender update was interrupted).
   * Awards with nothing to finish are never returned, so a long history or a large number of ordinary pending awards cannot crowd a
   * real interrupted decision out of the batch. Read-only: it changes nothing and creates nothing.
   */
  findReconciliationCandidates(limit?: number): Promise<string[]>;
  /**
   * Sweeps the candidates above; returns only those repaired or found inconsistent. One record that cannot be processed does not stop
   * the others: it is reported as `consistent: false` with a generic issue and is retried by the next sweep.
   */
  reconcileAll(limit?: number): Promise<AwardReconciliation[]>;
  findByAwardId(awardId: string): Promise<AwardDecision[]>;
  findByTenderId(tenderId: string): Promise<AwardDecision[]>;
}
