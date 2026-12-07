import { randomUUID } from "node:crypto";
import type { AwardReconciliationSettings } from "@/infrastructure/configuration/AwardReconciliationConfiguration";
import type { AwardReconciliationRunnerInterface, ReconciliationRunSummary } from "@/interfaces/services/AwardReconciliationRunnerInterface";

/** The part of the application logger the worker uses. */
export interface WorkerLogger {
  logInfo(message: string, context?: Record<string, unknown>): void;
  logWarning(message: string, context?: Record<string, unknown>): void;
}

export interface WorkerTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
const realTimers: WorkerTimers = { setTimeout: (cb, ms) => setTimeout(cb, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) };

export type WorkerStartResult = "started" | "already-started" | "already-running-in-process" | "disabled";

/**
 * Stage 6G: runs the award reconciliation on a schedule, in ONE long-lived Node process (see scripts/award-reconciliation-worker.ts).
 * It is deliberately not started by importing anything: only `start()` schedules work, and only when the settings say `enabled`.
 *
 *  - NO OVERLAP: the next run is scheduled when the previous one has FINISHED (a chained timeout, never an interval), and `runOnce`
 *    also refuses to start while a run is in flight (a skipped summary with reason "overlap").
 *  - ONE WORKER PER PROCESS: a second `start()` on the same instance is a no-op, and a second instance cannot start while another is
 *    active in this process.
 *  - CLEAN SHUTDOWN: `stop()` cancels the timer, asks the run in progress to stop at its next record boundary, waits for it, and only
 *    then resolves. A run never writes after `stop()` has resolved.
 *  - A run that throws (it should not: the use case isolates records) is logged by error NAME only and the schedule continues.
 *  - LOGGING: runId, times, duration and counts; failures as awardId / tenderId / code. Never bid data, scores, documents, justification
 *    text, connection strings, error messages or secrets.
 * Several processes may run this worker at once: every reconciliation write is conditional and idempotent, so that is safe (see
 * AwardReconciliationUseCase); it only costs duplicate reads.
 */
export class AwardReconciliationWorker {
  static #active: AwardReconciliationWorker | null = null;

  #started = false;
  #stopping = false;
  #timer: unknown = null;
  #current: Promise<ReconciliationRunSummary> | null = null;

  constructor(
    private readonly runner: AwardReconciliationRunnerInterface,
    private readonly settings: AwardReconciliationSettings,
    private readonly logger: WorkerLogger,
    private readonly timers: WorkerTimers = realTimers,
    private readonly now: () => Date = () => new Date(),
    private readonly newRunId: () => string = randomUUID,
  ) {}

  get isStarted(): boolean { return this.#started; }
  get isRunning(): boolean { return this.#current !== null; }

  start(): WorkerStartResult {
    if (!this.settings.enabled) {
      this.logger.logInfo("Award reconciliation worker is disabled (AWARD_RECONCILIATION_ENABLED is not true); nothing was started.");
      return "disabled";
    }
    if (this.#started) return "already-started";
    if (AwardReconciliationWorker.#active !== null) {
      this.logger.logWarning("Award reconciliation worker not started: another worker is already active in this process.");
      return "already-running-in-process";
    }
    AwardReconciliationWorker.#active = this;
    this.#started = true;
    this.#stopping = false;
    this.logger.logInfo("Award reconciliation worker started.", { intervalSeconds: this.settings.intervalSeconds, batchSize: this.settings.batchSize });
    void this.#cycle();
    return "started";
  }

  /** One reconciliation run now. Skipped (not queued) while another run is in flight or while stopping. */
  runOnce(): Promise<ReconciliationRunSummary> {
    if (this.#current !== null) return Promise.resolve(this.#skipped("overlap"));
    if (this.#stopping) return Promise.resolve(this.#skipped("stopping"));
    const run = this.#execute();
    this.#current = run;
    const clear = () => { if (this.#current === run) this.#current = null; };
    run.then(clear, clear);
    return run;
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    if (this.#timer !== null) { this.timers.clearTimeout(this.#timer); this.#timer = null; }
    if (this.#current !== null) await this.#current.catch(() => undefined);
    if (this.#started) {
      this.#started = false;
      if (AwardReconciliationWorker.#active === this) AwardReconciliationWorker.#active = null;
      this.logger.logInfo("Award reconciliation worker stopped.");
    }
    this.#stopping = false;
  }

  async #cycle(): Promise<void> {
    if (!this.#started || this.#stopping) return;
    await this.runOnce().catch(() => undefined);
    if (!this.#started || this.#stopping) return;
    this.#timer = this.timers.setTimeout(() => { this.#timer = null; void this.#cycle(); }, this.settings.intervalSeconds * 1000);
  }

  async #execute(): Promise<ReconciliationRunSummary> {
    const runId = this.newRunId();
    const startedAt = this.now();
    this.logger.logInfo("Award reconciliation run started.", { runId });
    try {
      const summary = await this.runner.run({ limit: this.settings.batchSize, shouldContinue: () => !this.#stopping });
      const context = {
        runId, startedAt: summary.startedAt, completedAt: summary.completedAt, durationMs: summary.durationMs, skipped: summary.skipped, stoppedEarly: summary.stoppedEarly,
        inspected: summary.inspected, reconciled: summary.reconciled, alreadyConsistent: summary.alreadyConsistent, failed: summary.failed,
        recoverableFailures: summary.recoverableFailures, unrecoverableInconsistencies: summary.unrecoverableInconsistencies,
        decisionsCompleted: summary.decisionsCompleted, reevaluationsCompleted: summary.reevaluationsCompleted, awardsRestarted: summary.awardsRestarted,
      };
      if (summary.failed > 0) this.logger.logWarning("Award reconciliation run finished with failures.", { ...context, failures: summary.failures });
      else this.logger.logInfo("Award reconciliation run finished.", context);
      return { ...summary, runId };
    } catch (error) {
      const completedAt = this.now();
      const durationMs = Math.max(completedAt.getTime() - startedAt.getTime(), 0);
      this.logger.logWarning("Award reconciliation run failed; it will be retried at the next interval.", { runId, durationMs, errorName: error instanceof Error ? error.name : "UnknownError" });
      return { ...this.#empty(runId, startedAt, completedAt), failed: 1, recoverableFailures: 1, failures: [{ kind: "decision", recoverable: true, code: "RUN_FAILED" }] };
    }
  }

  #skipped(reason: "overlap" | "stopping"): ReconciliationRunSummary {
    const at = this.now();
    const summary = { ...this.#empty(this.newRunId(), at, at), skipped: true, skipReason: reason };
    this.logger.logInfo("Award reconciliation run skipped.", { runId: summary.runId, reason });
    return summary;
  }

  #empty(runId: string, startedAt: Date, completedAt: Date): ReconciliationRunSummary {
    return {
      runId, startedAt: startedAt.toISOString(), completedAt: completedAt.toISOString(), durationMs: Math.max(completedAt.getTime() - startedAt.getTime(), 0),
      skipped: false, stoppedEarly: false, inspected: 0, reconciled: 0, alreadyConsistent: 0, failed: 0, recoverableFailures: 0, unrecoverableInconsistencies: 0,
      decisionsCompleted: 0, reevaluationsCompleted: 0, awardsRestarted: 0, failures: [],
    };
  }
}
