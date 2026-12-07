import { parseNotificationWorkerSettings } from "@/infrastructure/configuration/NotificationWorkerConfiguration";
import type { NotificationRunnerInterface } from "@/interfaces/services/NotificationRunnerInterface";
import { NotificationWorker, type NotificationWorkerLogger as WorkerLogger, type NotificationWorkerTimers as WorkerTimers } from "@/infrastructure/scheduling/NotificationWorker";

export interface WorkerRunnerDependencies {
  env: Readonly<Record<string, string | undefined>>;
  args: readonly string[];
  /** Built only AFTER the settings are valid and enabled: nothing touches the database before that. */
  createRuntime: () => { runner: NotificationRunnerInterface; logger: WorkerLogger; closeStorage: () => Promise<void> };
  /** Registers a handler for a shutdown signal and returns a function that removes it. */
  onShutdownSignal: (handler: (signal: string) => void) => () => void;
  print: (line: string) => void;
  printError: (line: string) => void;
  timers?: WorkerTimers;
}

/**
 * Entry logic of `npm run worker:notifications`. Exit codes:
 *   0  disabled by configuration, `--once` finished without failures, or a clean shutdown after a signal
 *   1  invalid configuration or the runtime could not be created (nothing was started)
 *   2  `--once` finished but some events failed or were put back for retry (see the logged codes)
 * Without `--once` it runs until a shutdown signal, then stops the worker (finishing the current record), closes the database and
 * returns 0. A second signal while shutting down is ignored by this function; the caller may force-exit.
 */
export async function runNotificationWorker(deps: WorkerRunnerDependencies): Promise<number> {
  const parsed = parseNotificationWorkerSettings(deps.env);
  if (!parsed.ok) {
    deps.printError(`Notification worker not started: invalid configuration. ${parsed.problems.join("; ")}.`);
    return 1;
  }
  if (!parsed.settings.enabled) {
    deps.print("Notification worker is disabled. Set NOTIFICATION_WORKER_ENABLED=true to run it.");
    return 0;
  }
  let runtime: ReturnType<WorkerRunnerDependencies["createRuntime"]>;
  try {
    runtime = deps.createRuntime();
  } catch (error) {
    deps.printError(`Notification worker not started: the application could not be configured (${error instanceof Error ? error.name : "UnknownError"}).`);
    return 1;
  }
  const worker = new NotificationWorker(runtime.runner, parsed.settings, runtime.logger, deps.timers);
  let exitCode = 0;
  try {
    if (deps.args.includes("--once")) {
      const summary = await worker.runOnce();
      deps.print(JSON.stringify({ runId: summary.runId, inspected: summary.inspected, processed: summary.processed, notificationsCreated: summary.notificationsCreated, retried: summary.retried, failed: summary.failed, lostClaims: summary.lostClaims, remindersRecorded: summary.remindersRecorded, durationMs: summary.durationMs }));
      exitCode = summary.failed > 0 || summary.retried > 0 ? 2 : 0;
    } else if (worker.start() === "started") {
      await new Promise<void>((resolve) => {
        const remove = deps.onShutdownSignal((signal) => {
          deps.print(`Received ${signal}; stopping the notification worker.`);
          remove();
          resolve();
        });
      });
      await worker.stop();
    }
  } finally {
    try { await worker.stop(); } catch { /* already stopped */ }
    try { await runtime.closeStorage(); } catch { /* best effort */ }
  }
  return exitCode;
}
