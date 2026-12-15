import { afterEach, describe, expect, it } from "vitest";
import { parseNotificationWorkerSettings } from "@/infrastructure/configuration/NotificationWorkerConfiguration";
import { NotificationWorker, type NotificationWorkerTimers } from "@/infrastructure/scheduling/NotificationWorker";
import type { NotificationRunSummary } from "@/interfaces/services/NotificationRunnerInterface";
import { runNotificationWorker } from "../../scripts/notificationWorkerRunner";

// No database, no real timers: lifecycle, scheduling, logging and exit codes are driven with fakes. NOTHING here is a real-MongoDB test.
const summary = (over: Partial<NotificationRunSummary> = {}): NotificationRunSummary => ({
  runId: "r", startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:01.000Z", durationMs: 1000, skipped: false, stoppedEarly: false, inspected: 0, processed: 0,
  notificationsCreated: 0, lostClaims: 0, retried: 0, failed: 0, remindersRecorded: 0, eventsPurged: 0, notificationsPurged: 0, outbox: { Pending: 0, Processing: 0, Processed: 0, Failed: 0 }, failures: [], ...over,
});
class FakeTimers implements NotificationWorkerTimers {
  scheduled: Array<{ id: number; cb: () => void; ms: number }> = [];
  #next = 1;
  setTimeout(cb: () => void, ms: number) { const id = this.#next++; this.scheduled.push({ id, cb, ms }); return id; }
  clearTimeout(h: unknown) { this.scheduled = this.scheduled.filter((t) => t.id !== h); }
  fire() { const t = this.scheduled.shift(); t?.cb(); }
}
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
function logger() {
  const lines: Array<{ level: string; message: string; context?: Record<string, unknown> }> = [];
  return { lines, logInfo: (message: string, context?: Record<string, unknown>) => lines.push({ level: "info", message, context }), logWarning: (message: string, context?: Record<string, unknown>) => lines.push({ level: "warn", message, context }) };
}
const settings = (over = {}) => ({ enabled: true, intervalSeconds: 15, batchSize: 100, leaseSeconds: 120, maxAttempts: 5, upcomingDays: 7, readRetentionDays: 90, ...over });
let workers: NotificationWorker[] = [];
afterEach(async () => { for (const w of workers) await w.stop(); workers = []; });
const make = (runner: { run: (o?: never) => Promise<NotificationRunSummary> }, over = {}, timers = new FakeTimers(), log = logger()) => {
  const w = new NotificationWorker(runner as never, settings(over), log, timers);
  workers.push(w);
  return { w, timers, log };
};

describe("notification worker configuration", () => {
  it("is OFF by default with safe defaults", () => {
    expect(parseNotificationWorkerSettings({})).toEqual({ ok: true, settings: settings({ enabled: false }) });
  });
  it("accepts valid values and rejects invalid ones by NAME only", () => {
    expect(parseNotificationWorkerSettings({ NOTIFICATION_WORKER_ENABLED: "TRUE", NOTIFICATION_WORKER_INTERVAL_SECONDS: "30", NOTIFICATION_WORKER_MAX_ATTEMPTS: "3" })).toMatchObject({ ok: true, settings: { enabled: true, intervalSeconds: 30, maxAttempts: 3 } });
    const r = parseNotificationWorkerSettings({ NOTIFICATION_WORKER_ENABLED: "yes-sk-live-abc", NOTIFICATION_WORKER_INTERVAL_SECONDS: "1", NOTIFICATION_WORKER_BATCH_SIZE: "mongodb://u:pw@h", NOTIFICATION_WORKER_LEASE_SECONDS: "5", NOTIFICATION_WORKER_MAX_ATTEMPTS: "0", NOTIFICATION_MILESTONE_UPCOMING_DAYS: "61", NOTIFICATION_READ_RETENTION_DAYS: "1" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems).toHaveLength(7);
    expect(JSON.stringify(r.problems)).not.toMatch(/sk-live|mongodb:|pw@/);
  });
});

describe("notification worker lifecycle", () => {
  it("does nothing when disabled", async () => {
    let runs = 0;
    const { w, timers } = make({ run: async () => { runs += 1; return summary(); } }, { enabled: false });
    expect(w.start()).toBe("disabled");
    await flush();
    expect(runs).toBe(0);
    expect(timers.scheduled).toEqual([]);
  });
  it("runs immediately, schedules the next run only after it finished (no overlap), and passes the batch size", async () => {
    const limits: unknown[] = [];
    let release: () => void = () => undefined;
    const { w, timers } = make({ run: (o?: { limit?: number }) => { limits.push(o?.limit); return new Promise<NotificationRunSummary>((r) => { release = () => r(summary()); }); } });
    expect(w.start()).toBe("started");
    await flush();
    expect(limits).toEqual([100]);
    expect(timers.scheduled).toHaveLength(0); // still running: nothing scheduled
    expect((await w.runOnce()).skipReason).toBe("overlap");
    release();
    await flush();
    expect(timers.scheduled).toHaveLength(1);
    expect(timers.scheduled[0]!.ms).toBe(15_000);
  });
  it("one failing run does not stop the schedule; the failure is logged without data", async () => {
    let n = 0;
    const { w, timers, log } = make({ run: async () => { n += 1; if (n === 1) throw Object.assign(new Error("db password=secret"), { name: "MongoError" }); return summary(); } });
    w.start();
    await flush();
    expect(timers.scheduled).toHaveLength(1);
    expect(JSON.stringify(log.lines)).not.toMatch(/secret/);
    timers.fire();
    await flush();
    expect(n).toBe(2);
  });
  it("logs counts and codes only, never notification text or user data", async () => {
    const { w, log } = make({ run: async () => summary({ inspected: 2, retried: 1, failures: [{ eventId: "e1", type: "bid.submitted", recoverable: true, code: "DATABASE_ERROR" }] }) });
    w.start();
    await flush();
    const text = JSON.stringify(log.lines);
    expect(text).toMatch(/DATABASE_ERROR/);
    expect(text).not.toMatch(/recipientUserId|"title"|notificationId/);
  });
  it("only one worker per process; stop() waits for the run in progress and is idempotent", async () => {
    let release: () => void = () => undefined;
    const a = make({ run: () => new Promise<NotificationRunSummary>((r) => { release = () => r(summary()); }) });
    const b = make({ run: async () => summary() });
    expect(a.w.start()).toBe("started");
    expect(b.w.start()).toBe("already-running-in-process");
    await flush();
    let stopped = false;
    const stopping = a.w.stop().then(() => { stopped = true; });
    await flush();
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(a.w.isStarted).toBe(false);
    await a.w.stop();
    expect(b.w.start()).toBe("started");
  });
  it("can run alongside the award reconciliation worker (separate guards)", async () => {
    const { AwardReconciliationWorker } = await import("@/infrastructure/scheduling/AwardReconciliationWorker");
    const rec = new AwardReconciliationWorker({ run: async () => ({}) } as never, { enabled: true, intervalSeconds: 60, batchSize: 10 }, logger(), new FakeTimers());
    const mine = make({ run: async () => summary() });
    expect(rec.start()).toBe("started");
    expect(mine.w.start()).toBe("started");
    await rec.stop();
  });
});

describe("notification worker entry logic (exit codes)", () => {
  const baseDeps = (over: Partial<Parameters<typeof runNotificationWorker>[0]> = {}) => {
    const out: string[] = []; const err: string[] = [];
    let closed = 0; let created = 0; let signal: ((s: string) => void) | null = null;
    const deps = {
      env: { NOTIFICATION_WORKER_ENABLED: "true" }, args: [] as string[],
      createRuntime: () => { created += 1; return { runner: { run: async () => summary() }, logger: logger(), closeStorage: async () => { closed += 1; } }; },
      onShutdownSignal: (h: (s: string) => void) => { signal = h; return () => { signal = null; }; },
      print: (l: string) => out.push(l), printError: (l: string) => err.push(l), timers: new FakeTimers(), ...over,
    };
    return { deps, out, err, state: { get closed() { return closed; }, get created() { return created; }, fire: (s: string) => signal?.(s) } };
  };
  it("disabled: exit 0 and nothing is created", async () => {
    const { deps, state, out } = baseDeps({ env: {} });
    expect(await runNotificationWorker(deps)).toBe(0);
    expect(state.created).toBe(0);
    expect(out.join()).toMatch(/disabled/);
  });
  it("invalid configuration: exit 1, names only", async () => {
    const { deps, err, state } = baseDeps({ env: { NOTIFICATION_WORKER_ENABLED: "true", NOTIFICATION_WORKER_BATCH_SIZE: "abc-secret" } });
    expect(await runNotificationWorker(deps)).toBe(1);
    expect(state.created).toBe(0);
    expect(err.join()).toMatch(/NOTIFICATION_WORKER_BATCH_SIZE/);
    expect(err.join()).not.toMatch(/abc-secret/);
  });
  it("runtime creation failure: exit 1 with the error name only", async () => {
    const { deps, err } = baseDeps({ createRuntime: () => { throw Object.assign(new Error("MONGODB_URI=mongodb://u:p@h"), { name: "MissingConfigurationException" }); } });
    expect(await runNotificationWorker(deps)).toBe(1);
    expect(err.join()).not.toMatch(/mongodb:|u:p/);
  });
  it("--once: exit 0 when clean, 2 when events failed or were put back for retry; the database is closed", async () => {
    const clean = baseDeps({ args: ["--once"] });
    expect(await runNotificationWorker(clean.deps)).toBe(0);
    expect(clean.state.closed).toBe(1);
    for (const bad of [{ failed: 1 }, { retried: 1 }]) {
      const d = baseDeps({ args: ["--once"], createRuntime: () => ({ runner: { run: async () => summary(bad) }, logger: logger(), closeStorage: async () => undefined }) });
      expect(await runNotificationWorker(d.deps)).toBe(2);
    }
  });
  it("runs until a shutdown signal, then stops cleanly, closes the database and exits 0", async () => {
    const { deps, state, out } = baseDeps();
    const running = runNotificationWorker(deps);
    await flush();
    expect(state.created).toBe(1);
    state.fire("SIGTERM");
    expect(await running).toBe(0);
    expect(state.closed).toBe(1);
    expect(out.join()).toMatch(/SIGTERM/);
  });
});

describe("the notification worker is never started by the web application", () => {
  it("is referenced only by its module and its script; no timers or worker code in the route/controller layers", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const files = walk("src").filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.filter((f) => /NotificationWorker\b/.test(readFileSync(f, "utf8")) && !f.endsWith("NotificationWorker.ts"))).toEqual([]);
    // Stage 16 (deliberate, user-requested): ONE server module may run a timer, the in-process job runner that closes expired tenders and
    // delivers notifications. It must not be the worker class and must be started only from the Next.js instrumentation hook.
    const timerFiles = files
      .filter((f) => /\bsetInterval\(/.test(readFileSync(f, "utf8")))
      .map((f) => f.replace(/\\/g, "/"))
      .sort();
    // The bell also polls the notification API from the browser so the chime can play while the user stays on a page. That timer is
    // display-only: it must never run any worker/job code.
    expect(timerFiles).toEqual(["src/infrastructure/scheduling/InProcessJobs.ts", "src/presentation/notifications/NotificationBell.tsx"]);
    expect(readFileSync("src/infrastructure/scheduling/InProcessJobs.ts", "utf8")).not.toMatch(/NotificationWorker\b|AwardReconciliationWorker/);
    expect(readFileSync("src/presentation/notifications/NotificationBell.tsx", "utf8")).not.toMatch(/NotificationWorker\b|AwardReconciliationWorker/);
    // the award reconciliation worker was not extended: it knows nothing about notifications
    expect(readFileSync("src/infrastructure/scheduling/AwardReconciliationWorker.ts", "utf8")).not.toMatch(/notification/i);
  });
});
