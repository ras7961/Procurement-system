/**
 * Stage 16: small periodic jobs that run INSIDE the web server process, so the application works without anyone starting a separate worker:
 *   1. close Published tenders whose submission deadline has passed;
 *   2. deliver pending workflow events as in-app notifications.
 * Both are idempotent (events are claimed atomically; a tender already closed is skipped), so running them next to the separate
 * notification worker, or in several server processes, is safe. One loop per process (a global guard survives hot reloads).
 * Settings: IN_PROCESS_JOBS ("false" turns it off; it never runs in tests) and IN_PROCESS_JOBS_INTERVAL_SECONDS (default 60, 5 to 3600).
 * Logging: counts and error names only, never notification text or user data.
 */
export interface JobTargets {
  tenderAutoCloser: { closeExpiredTenders(limit?: number): Promise<number> };
  notificationRunner: { run(options?: { limit?: number }): Promise<unknown> };
}
export interface JobSettings { enabled: boolean; intervalMs: number }

export function jobSettingsFrom(env: Record<string, string | undefined>): JobSettings {
  const seconds = Number(env.IN_PROCESS_JOBS_INTERVAL_SECONDS);
  const clamped = Number.isFinite(seconds) && seconds > 0 ? Math.min(3600, Math.max(5, seconds)) : 60;
  return { enabled: env.IN_PROCESS_JOBS !== "false" && env.NODE_ENV !== "test", intervalMs: clamped * 1000 };
}

/** One pass: never throws. Returns what happened, for logging and tests. */
export async function runJobsOnce(targets: JobTargets): Promise<{ closed: number; failed: string[] }> {
  const failed: string[] = [];
  let closed = 0;
  try { closed = await targets.tenderAutoCloser.closeExpiredTenders(); } catch (e) { failed.push(`close:${(e as Error)?.name ?? "error"}`); }
  try { await targets.notificationRunner.run({ limit: 100 }); } catch (e) { failed.push(`notify:${(e as Error)?.name ?? "error"}`); }
  return { closed, failed };
}

const GUARD = Symbol.for("procurement.inProcessJobs");
export function startInProcessJobs(getTargets: () => JobTargets, settings: JobSettings, log: (message: string) => void = console.info): "started" | "disabled" | "already-started" {
  if (!settings.enabled) return "disabled";
  const holder = globalThis as unknown as Record<symbol, unknown>;
  if (holder[GUARD]) return "already-started";
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap
    running = true;
    try {
      const result = await runJobsOnce(getTargets());
      if (result.closed > 0) log(`[jobs] closed ${result.closed} tender(s) past their deadline`);
      if (result.failed.length > 0) log(`[jobs] failed: ${result.failed.join(", ")}`);
    } catch (e) {
      log(`[jobs] could not start a run: ${(e as Error)?.name ?? "error"}`);
    } finally { running = false; }
  };
  const timer = setInterval(() => void tick(), settings.intervalMs);
  timer.unref?.();
  holder[GUARD] = timer;
  void tick();
  return "started";
}

/** Stage 26: stops the loop started by startInProcessJobs (used on shutdown). Safe when nothing is running. */
export function stopInProcessJobs(): void {
  const holder = globalThis as unknown as Record<symbol, unknown>;
  const timer = holder[GUARD] as ReturnType<typeof setInterval> | undefined;
  if (timer) clearInterval(timer);
  holder[GUARD] = undefined;
}
