import { randomUUID } from "node:crypto";
import type { NotificationWorkerSettings } from "@/infrastructure/configuration/NotificationWorkerConfiguration";
import type { NotificationRunSummary, NotificationRunnerInterface } from "@/interfaces/services/NotificationRunnerInterface";

/** The part of the application logger the worker uses. */
export interface NotificationWorkerLogger {
  logInfo(message: string, context?: Record<string, unknown>): void;
  logWarning(message: string, context?: Record<string, unknown>): void;
}
export interface NotificationWorkerTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
export type NotificationWorkerStartResult = "started" | "already-started" | "already-running-in-process" | "disabled";
const realTimers: NotificationWorkerTimers = { setTimeout: (cb, ms) => setTimeout(cb, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) };

/**
 * Stage 7: runs the notification processing on a schedule, in ONE long-lived Node process (see scripts/notification-worker.ts). It is a
 * SEPARATE worker from the award reconciliation worker (own settings, own entry point, own single-instance guard); the two share nothing.
 * Same lifecycle rules: nothing starts by importing; only `start()` schedules work and only when `enabled`; the next run is scheduled when the
 * previous one FINISHED (no overlap); `stop()` waits for the run in progress, which stops at its next event boundary. Several processes may
 * run it at once: events are claimed atomically, so each is handled by one worker at a time.
 * LOGGING: runId, times, counts; failures as event id / type / code. Never notification text, user data or secrets.
 */
export class NotificationWorker {
  static #active: NotificationWorker | null = null;
  #started = false;
  #stopping = false;
  #timer: unknown = null;
  #current: Promise<NotificationRunSummary> | null = null;

  constructor(
    private readonly runner: NotificationRunnerInterface,
    private readonly settings: NotificationWorkerSettings,
    private readonly logger: NotificationWorkerLogger,
    private readonly timers: NotificationWorkerTimers = realTimers,
    private readonly now: () => Date = () => new Date(),
    private readonly newRunId: () => string = randomUUID,
  ) {}

  get isStarted(): boolean { return this.#started; }
  get isRunning(): boolean { return this.#current !== null; }

  start(): NotificationWorkerStartResult {
    if (!this.settings.enabled) {
      this.logger.logInfo("Notification worker is disabled (NOTIFICATION_WORKER_ENABLED is not true); nothing was started.");
      return "disabled";
    }
    if (this.#started) return "already-started";
    if (NotificationWorker.#active !== null) {
      this.logger.logWarning("Notification worker not started: another notification worker is already active in this process.");
      return "already-running-in-process";
    }
    NotificationWorker.#active = this;
    this.#started = true;
    this.#stopping = false;
    this.logger.logInfo("Notification worker started.", { intervalSeconds: this.settings.intervalSeconds, batchSize: this.settings.batchSize });
    void this.#cycle();
    return "started";
  }

  runOnce(): Promise<NotificationRunSummary> {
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
      if (NotificationWorker.#active === this) NotificationWorker.#active = null;
      this.logger.logInfo("Notification worker stopped.");
    }
    this.#stopping = false;
  }

  async #cycle(): Promise<void> {
    if (!this.#started || this.#stopping) return;
    await this.runOnce().catch(() => undefined);
    if (!this.#started || this.#stopping) return;
    this.#timer = this.timers.setTimeout(() => { this.#timer = null; void this.#cycle(); }, this.settings.intervalSeconds * 1000);
  }

  async #execute(): Promise<NotificationRunSummary> {
    const runId = this.newRunId();
    const startedAt = this.now();
    try {
      const summary = await this.runner.run({ limit: this.settings.batchSize, shouldContinue: () => !this.#stopping });
      const { failures, ...counts } = summary;
      if (summary.failed > 0 || summary.retried > 0) this.logger.logWarning("Notification run finished with failures.", { ...counts, runId, failures });
      else if (summary.inspected > 0 || summary.remindersRecorded > 0) this.logger.logInfo("Notification run finished.", { ...counts, runId });
      return { ...summary, runId };
    } catch (error) {
      const completedAt = this.now();
      this.logger.logWarning("Notification run failed; it will be retried at the next interval.", { runId, errorName: error instanceof Error ? error.name : "UnknownError" });
      return { ...this.#empty(runId, startedAt, completedAt), failed: 1, failures: [{ eventId: "-", type: "-", recoverable: true, code: "RUN_FAILED" }] };
    }
  }

  #skipped(reason: "overlap" | "stopping"): NotificationRunSummary {
    const at = this.now();
    return { ...this.#empty(this.newRunId(), at, at), skipped: true, skipReason: reason };
  }

  #empty(runId: string, startedAt: Date, completedAt: Date): NotificationRunSummary {
    return {
      runId, startedAt: startedAt.toISOString(), completedAt: completedAt.toISOString(), durationMs: Math.max(completedAt.getTime() - startedAt.getTime(), 0), skipped: false, stoppedEarly: false,
      inspected: 0, processed: 0, notificationsCreated: 0, lostClaims: 0, retried: 0, failed: 0, remindersRecorded: 0, eventsPurged: 0, notificationsPurged: 0,
      outbox: { Pending: 0, Processing: 0, Processed: 0, Failed: 0 }, failures: [],
    };
  }
}
