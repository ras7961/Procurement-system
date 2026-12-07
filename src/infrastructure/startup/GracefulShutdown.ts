/**
 * Stage 26: closes what this process opened when it is told to stop (SIGTERM from a service manager or container, SIGINT from a terminal).
 * Next.js already stops accepting requests and exits on those signals; this adds the MongoDB connection close and the job timer stop,
 * best effort and bounded by a short deadline so a stuck close can never keep the process alive. Registered once per process.
 */
export interface ShutdownTargets {
  stopJobs(): void;
  closeDatabase(): Promise<void>;
}

const GUARD = Symbol.for("procurement.gracefulShutdown");

export function registerGracefulShutdown(targets: ShutdownTargets, log: (message: string) => void = console.info, deadlineMs = 5000): boolean {
  const holder = globalThis as unknown as Record<symbol, unknown>;
  if (holder[GUARD]) return false;
  holder[GUARD] = true;
  let started = false;
  const shutdown = (signal: string) => {
    if (started) return;
    started = true;
    log(`[shutdown] ${signal} received: stopping jobs and closing the database connection`);
    try { targets.stopJobs(); } catch { /* ignore */ }
    const timer = setTimeout(() => log("[shutdown] database close timed out"), deadlineMs);
    timer.unref?.();
    targets.closeDatabase().then(() => log("[shutdown] done"), () => log("[shutdown] database close failed")).finally(() => clearTimeout(timer));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  return true;
}
