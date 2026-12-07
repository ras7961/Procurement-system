/**
 * Port for the scheduled award reconciliation (Stage 6G). The background worker (infrastructure) depends only on this; the use case
 * behind it lives in `usecases/award`. A run finishes interrupted work that was ALREADY decided or already derived from stored records.
 * It never records, changes or reverses an award decision, never approves, rejects or returns an award, and never creates a contract.
 */
export type ReconciliationFailureKind = "decision" | "reevaluation" | "award-restart";

/** One record that could not be reconciled. Identifiers and a code only: never bid data, justification text or an error message. */
export interface ReconciliationFailure {
  kind: ReconciliationFailureKind;
  awardId?: string;
  tenderId?: string;
  /** true: probably transient (database trouble), a later run retries it. false: an inconsistency that needs a person. */
  recoverable: boolean;
  code: string;
}

export interface ReconciliationRunSummary {
  runId: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  /** true when this run did nothing because the worker decided not to run (see skipReason). */
  skipped: boolean;
  skipReason?: "overlap" | "stopping";
  /** true when shutdown was requested part-way: the records not yet reached are left for the next run. */
  stoppedEarly: boolean;
  /** Records examined: interrupted-decision candidates, open reevaluations and returned awards checked. */
  inspected: number;
  /** Records this run actually repaired (decision effects applied, reevaluations completed, replacement awards prepared). */
  reconciled: number;
  /** Records that needed nothing. */
  alreadyConsistent: number;
  /** recoverableFailures + unrecoverableInconsistencies. */
  failed: number;
  recoverableFailures: number;
  unrecoverableInconsistencies: number;
  /** Parts of `reconciled`, for operators. */
  decisionsCompleted: number;
  reevaluationsCompleted: number;
  awardsRestarted: number;
  /** At most 50 entries. */
  failures: ReconciliationFailure[];
}

export interface AwardReconciliationRunnerInterface {
  run(options?: { limit?: number; shouldContinue?: () => boolean }): Promise<ReconciliationRunSummary>;
}
