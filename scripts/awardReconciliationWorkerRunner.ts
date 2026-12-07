import { parseAwardReconciliationSettings } from "@/infrastructure/configuration/AwardReconciliationConfiguration";
import type { AwardReconciliationRunnerInterface } from "@/interfaces/services/AwardReconciliationRunnerInterface";
import { AwardReconciliationWorker, type WorkerLogger, type WorkerTimers } from "@/infrastructure/scheduling/AwardReconciliationWorker";

export interface WorkerRunnerDependencies {
  env: Readonly<Record<string, string | undefined>>;
  args: readonly string[];
  /** Built only AFTER the settings are valid and enabled: nothing touches the database before that. */
  createRuntime: () => { runner: AwardReconciliationRunnerInterface; logger: WorkerLogger; closeStorage: () => Promise<void> };
  /** Registers a handler for a shutdown signal and returns a function that removes it. */
  onShutdownSignal: (handler: (signal: string) => void) => () => void;
  print: (line: string) => void;
  printError: (line: string) => void;
  timers?: WorkerTimers;
}

/**
 * Entry logic of `npm run worker:award-reconciliation`. Exit codes:
 *   0  disabled by configuration, `--once` finished without failures, or a clean shutdown after a signal
 *   1  invalid configuration or the runtime could not be created (nothing was started)
 *   2  `--once` finished but some records failed or are inconsistent (see the logged codes)
 * Without `--once` it runs until a shutdown signal, then stops the worker (finishing the current record), closes the database and
 * returns 0. A second signal while shutting down is ignored by this function; the caller may force-exit.
 */
export async function runAwardReconciliationWorker(deps: WorkerRunnerDependencies): Promise<number> {
  const parsed = parseAwardReconciliationSettings(deps.env);
  if (!parsed.ok) {
    deps.printError(`Award reconciliation worker not started: invalid configuration. ${parsed.problems.join("; ")}.`);
    return 1;
  }
  if (!parsed.settings.enabled) {
    deps.print("Award reconciliation worker is disabled. Set AWARD_RECONCILIATION_ENABLED=true to run it.");
    return 0;
  }
  let runtime: ReturnType<WorkerRunnerDependencies["createRuntime"]>;
  try {
    runtime = deps.createRuntime();
  } catch (error) {
    deps.printError(`Award reconciliation worker not started: the application could not be configured (${error instanceof Error ? error.name : "UnknownError"}).`);
    return 1;
  }
  const worker = new AwardReconciliationWorker(runtime.runner, parsed.settings, runtime.logger, deps.timers);
  let exitCode = 0;
  try {
    if (deps.args.includes("--once")) {
      const summary = await worker.runOnce();
      deps.print(JSON.stringify({ runId: summary.runId, inspected: summary.inspected, reconciled: summary.reconciled, alreadyConsistent: summary.alreadyConsistent, failed: summary.failed, recoverableFailures: summary.recoverableFailures, unrecoverableInconsistencies: summary.unrecoverableInconsistencies, durationMs: summary.durationMs }));
      exitCode = summary.failed > 0 ? 2 : 0;
    } else if (worker.start() === "started") {
      await new Promise<void>((resolve) => {
        const remove = deps.onShutdownSignal((signal) => {
          deps.print(`Received ${signal}; stopping the award reconciliation worker.`);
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
