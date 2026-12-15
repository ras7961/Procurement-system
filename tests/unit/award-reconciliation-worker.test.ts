import { afterEach, describe, expect, it } from "vitest";
import { parseAwardReconciliationSettings } from "@/infrastructure/configuration/AwardReconciliationConfiguration";
import { AwardReconciliationWorker, type WorkerTimers } from "@/infrastructure/scheduling/AwardReconciliationWorker";
import type { ReconciliationRunSummary } from "@/interfaces/services/AwardReconciliationRunnerInterface";
import { runAwardReconciliationWorker } from "../../scripts/awardReconciliationWorkerRunner";

// No database, no real timers: the worker's lifecycle, scheduling and logging are driven with fakes. NOTHING here is a real-MongoDB test.
const summary = (over: Partial<ReconciliationRunSummary> = {}): ReconciliationRunSummary => ({
  runId: "r", startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:01.000Z", durationMs: 1000, skipped: false, stoppedEarly: false, inspected: 0, reconciled: 0,
  alreadyConsistent: 0, failed: 0, recoverableFailures: 0, unrecoverableInconsistencies: 0, decisionsCompleted: 0, reevaluationsCompleted: 0, awardsRestarted: 0, failures: [], ...over,
});
class FakeTimers implements WorkerTimers {
  scheduled: Array<{ id: number; cb: () => void; ms: number }> = [];
  cleared: number[] = [];
  #next = 1;
  setTimeout(cb: () => void, ms: number) { const id = this.#next++; this.scheduled.push({ id, cb, ms }); return id; }
  clearTimeout(h: unknown) { this.cleared.push(h as number); this.scheduled = this.scheduled.filter((t) => t.id !== h); }
  fire() { const t = this.scheduled.shift(); t?.cb(); }
}
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
function logger() {
  const lines: Array<{ level: string; message: string; context?: Record<string, unknown> }> = [];
  return { lines, logInfo: (message: string, context?: Record<string, unknown>) => lines.push({ level: "info", message, context }), logWarning: (message: string, context?: Record<string, unknown>) => lines.push({ level: "warn", message, context }) };
}
const settings = (over = {}) => ({ enabled: true, intervalSeconds: 30, batchSize: 50, ...over });
let workers: AwardReconciliationWorker[] = [];
afterEach(async () => { for (const w of workers) await w.stop(); workers = []; });
const make = (runner: { run: (o?: never) => Promise<ReconciliationRunSummary> }, over = {}, timers = new FakeTimers(), log = logger()) => {
  const w = new AwardReconciliationWorker(runner as never, settings(over), log, timers);
  workers.push(w);
  return { w, timers, log };
};

describe("configuration", () => {
  it("is OFF by default and has safe defaults", () => {
    expect(parseAwardReconciliationSettings({})).toEqual({ ok: true, settings: { enabled: false, intervalSeconds: 60, batchSize: 200 } });
  });
  it("accepts explicit valid values", () => {
    expect(parseAwardReconciliationSettings({ AWARD_RECONCILIATION_ENABLED: "TRUE", AWARD_RECONCILIATION_INTERVAL_SECONDS: "15", AWARD_RECONCILIATION_BATCH_SIZE: "500" })).toEqual({ ok: true, settings: { enabled: true, intervalSeconds: 15, batchSize: 500 } });
  });
  it("rejects invalid values by NAME only, never echoing a value", () => {
    const r = parseAwardReconciliationSettings({ AWARD_RECONCILIATION_ENABLED: "yes-please-sk-live-abc", AWARD_RECONCILIATION_INTERVAL_SECONDS: "5", AWARD_RECONCILIATION_BATCH_SIZE: "mongodb://user:pw@host" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems).toHaveLength(3);
    expect(JSON.stringify(r.problems)).not.toMatch(/sk-live|mongodb:|pw@|yes-please/);
    for (const bad of [{ AWARD_RECONCILIATION_INTERVAL_SECONDS: "3601" }, { AWARD_RECONCILIATION_INTERVAL_SECONDS: "1.5" }, { AWARD_RECONCILIATION_INTERVAL_SECONDS: "-1" }, { AWARD_RECONCILIATION_BATCH_SIZE: "0" }, { AWARD_RECONCILIATION_BATCH_SIZE: "1001" }]) {
      expect(parseAwardReconciliationSettings(bad).ok).toBe(false);
    }
  });
});

describe("worker lifecycle", () => {
  it("does nothing when disabled", async () => {
    let runs = 0;
    const { w, timers } = make({ run: async () => { runs += 1; return summary(); } }, { enabled: false });
    expect(w.start()).toBe("disabled");
    await flush();
    expect(runs).toBe(0);
    expect(timers.scheduled).toEqual([]);
    expect(w.isStarted).toBe(false);
  });

  it("when enabled runs at once, passes the batch size, then schedules the next run after the interval", async () => {
    const calls: Array<{ limit?: number }> = [];
    const { w, timers, log } = make({ run: async (o) => { calls.push(o as never); return summary({ inspected: 3, reconciled: 1 }); } });
    expect(w.start()).toBe("started");
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.limit).toBe(50);
    expect(timers.scheduled).toHaveLength(1);
    expect(timers.scheduled[0]!.ms).toBe(30_000);
    timers.fire();
    await flush();
    expect(calls).toHaveLength(2);
    expect(timers.scheduled).toHaveLength(1);
    const finished = log.lines.find((l) => l.message === "Award reconciliation run finished.");
    expect(finished?.context).toMatchObject({ inspected: 3, reconciled: 1, failed: 0, skipped: false });
    expect(finished?.context?.runId).toBeTruthy();
  });

  it("never overlaps: the next run is scheduled only AFTER the current one ends, and runOnce during a run is skipped", async () => {
    let release!: () => void;
    let runs = 0;
    const { w, timers } = make({ run: () => { runs += 1; return new Promise<ReconciliationRunSummary>((resolve) => { release = () => resolve(summary()); }); } });
    w.start();
    await flush();
    expect(w.isRunning).toBe(true);
    expect(timers.scheduled).toHaveLength(0); // nothing scheduled while running
    const second = await w.runOnce();
    expect(second).toMatchObject({ skipped: true, skipReason: "overlap" });
    expect(runs).toBe(1);
    release();
    await flush();
    expect(w.isRunning).toBe(false);
    expect(timers.scheduled).toHaveLength(1);
  });

  it("ignores a second start() and refuses a second worker in the same process", async () => {
    let runs = 0;
    const runner = { run: async () => { runs += 1; return summary(); } };
    const a = make(runner);
    const b = make(runner);
    expect(a.w.start()).toBe("started");
    expect(a.w.start()).toBe("already-started");
    expect(b.w.start()).toBe("already-running-in-process");
    await flush();
    expect(runs).toBe(1);
    expect(a.timers.scheduled).toHaveLength(1);
    expect(b.timers.scheduled).toHaveLength(0);
    await a.w.stop();
    expect(b.w.start()).toBe("started"); // the slot is free again after a clean stop
  });

  it("stop() cancels the timer, lets the run in progress finish and asks it to stop at its next record", async () => {
    let release!: () => void;
    let sawStop: boolean | null = null;
    const { w, timers } = make({ run: (o) => new Promise<ReconciliationRunSummary>((resolve) => { release = () => { sawStop = !(o as unknown as { shouldContinue: () => boolean }).shouldContinue(); resolve(summary({ stoppedEarly: true })); }; }) });
    w.start();
    await flush();
    let stopped = false;
    const stopping = w.stop().then(() => { stopped = true; });
    await flush();
    expect(stopped).toBe(false); // waiting for the run in flight
    release();
    await stopping;
    expect(sawStop).toBe(true);
    expect(w.isStarted).toBe(false);
    expect(timers.scheduled).toHaveLength(0);
  });

  it("stop() clears a pending timer and nothing runs afterwards", async () => {
    let runs = 0;
    const { w, timers } = make({ run: async () => { runs += 1; return summary(); } });
    w.start();
    await flush();
    expect(timers.scheduled).toHaveLength(1);
    await w.stop();
    expect(timers.cleared).toHaveLength(1);
    timers.fire();
    await flush();
    expect(runs).toBe(1);
  });

  it("keeps its schedule when a run throws, logging only the error NAME and no message", async () => {
    let n = 0;
    const { w, timers, log } = make({ run: async () => { n += 1; if (n === 1) throw Object.assign(new Error("connect ECONNREFUSED mongodb://admin:hunter2@db"), { name: "MongoServerSelectionError" }); return summary(); } });
    w.start();
    await flush();
    expect(JSON.stringify(log.lines)).not.toMatch(/hunter2|ECONNREFUSED|mongodb:/);
    expect(log.lines.find((l) => l.message.includes("failed"))?.context).toMatchObject({ errorName: "MongoServerSelectionError" });
    expect(timers.scheduled).toHaveLength(1);
    timers.fire();
    await flush();
    expect(n).toBe(2);
  });

  it("logs failures as ids and codes (a warning), and the log never carries procurement content", async () => {
    const { w, log } = make({ run: async () => summary({ failed: 1, unrecoverableInconsistencies: 1, failures: [{ kind: "decision", awardId: "a-1", tenderId: "t-1", recoverable: false, code: "STALE_REPORT" }] }) });
    w.start();
    await flush();
    const warn = log.lines.find((l) => l.level === "warn");
    expect(warn?.context).toMatchObject({ failed: 1, unrecoverableInconsistencies: 1, failures: [{ awardId: "a-1", code: "STALE_REPORT" }] });
    expect(JSON.stringify(log.lines)).not.toMatch(/justification|price|score|secret|password/i);
  });

  it("does not start anything just because the module is imported", async () => {
    // importing the worker module (done at the top of this file) created no timer and no run: constructing is inert too
    const timers = new FakeTimers();
    new AwardReconciliationWorker({ run: async () => summary() } as never, settings(), logger(), timers);
    await flush();
    expect(timers.scheduled).toEqual([]);
  });
});

describe("worker entry logic (exit codes, startup and shutdown)", () => {
  const baseDeps = (over: Partial<Parameters<typeof runAwardReconciliationWorker>[0]> = {}) => {
    const out: string[] = []; const err: string[] = [];
    let closed = 0; let created = 0; let signal: ((s: string) => void) | null = null;
    const deps = {
      env: { AWARD_RECONCILIATION_ENABLED: "true" }, args: [] as string[],
      createRuntime: () => { created += 1; return { runner: { run: async () => summary() }, logger: logger(), closeStorage: async () => { closed += 1; } }; },
      onShutdownSignal: (h: (s: string) => void) => { signal = h; return () => { signal = null; }; },
      print: (l: string) => out.push(l), printError: (l: string) => err.push(l), timers: new FakeTimers(), ...over,
    };
    return { deps, out, err, state: { get closed() { return closed; }, get created() { return created; }, fire: (s: string) => signal?.(s) } };
  };

  it("disabled: exit 0, and the application/database is never created", async () => {
    const { deps, out, state } = baseDeps({ env: {} });
    expect(await runAwardReconciliationWorker(deps)).toBe(0);
    expect(state.created).toBe(0);
    expect(out.join()).toMatch(/disabled/);
  });
  it("invalid configuration: exit 1, names only, nothing created", async () => {
    const { deps, err, state } = baseDeps({ env: { AWARD_RECONCILIATION_ENABLED: "true", AWARD_RECONCILIATION_INTERVAL_SECONDS: "abc-secret" } });
    expect(await runAwardReconciliationWorker(deps)).toBe(1);
    expect(state.created).toBe(0);
    expect(err.join()).toMatch(/AWARD_RECONCILIATION_INTERVAL_SECONDS/);
    expect(err.join()).not.toMatch(/abc-secret/);
  });
  it("runtime creation failure: exit 1 with the error name only", async () => {
    const { deps, err } = baseDeps({ createRuntime: () => { throw Object.assign(new Error("MONGODB_URI=mongodb://u:p@h"), { name: "MissingConfigurationException" }); } });
    expect(await runAwardReconciliationWorker(deps)).toBe(1);
    expect(err.join()).toMatch(/MissingConfigurationException/);
    expect(err.join()).not.toMatch(/mongodb:|u:p/);
  });
  it("--once: one run, exit 0 when clean and 2 when records failed; the database is closed either way", async () => {
    const clean = baseDeps({ args: ["--once"] });
    expect(await runAwardReconciliationWorker(clean.deps)).toBe(0);
    expect(clean.state.closed).toBe(1);
    const bad = baseDeps({ args: ["--once"], createRuntime: () => ({ runner: { run: async () => summary({ failed: 1, recoverableFailures: 1 }) }, logger: logger(), closeStorage: async () => undefined }) });
    expect(await runAwardReconciliationWorker(bad.deps)).toBe(2);
  });
  it("runs until a shutdown signal, then stops cleanly, closes the database and exits 0", async () => {
    const { deps, state, out } = baseDeps();
    const running = runAwardReconciliationWorker(deps);
    await flush();
    expect(state.created).toBe(1);
    expect(state.closed).toBe(0);
    state.fire("SIGTERM");
    expect(await running).toBe(0);
    expect(state.closed).toBe(1);
    expect(out.join()).toMatch(/SIGTERM/);
  });
});

describe("the worker is never started by the web application", () => {
  it("is referenced only by its own module and the dedicated script; there is no instrumentation hook and no server timer except the in-process job runner", async () => {
    const { readdirSync, readFileSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const files = walk("src").filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.filter((f) => /AwardReconciliationWorker/.test(readFileSync(f, "utf8")) && !f.endsWith("AwardReconciliationWorker.ts"))).toEqual([]);
    // Stage 16 (deliberate, user-requested): the one instrumentation hook only starts the in-process jobs (tender auto-close and notification delivery);
    // award reconciliation is NOT part of it, and the only server timer in src is that job runner's.
    expect(existsSync("instrumentation.ts")).toBe(false);
    expect(readFileSync("src/instrumentation.ts", "utf8")).not.toMatch(/AwardReconciliation/);
    expect(readFileSync("src/infrastructure/scheduling/InProcessJobs.ts", "utf8")).not.toMatch(/AwardReconciliation/);
    const timerFiles = files
      .filter((f) => /\bsetInterval\(/.test(readFileSync(f, "utf8")))
      .map((f) => f.replace(/\\/g, "/"))
      .sort();
    // The bell also polls the notification API from the browser so the chime can play while the user stays on a page. That timer is
    // display-only and awards no reconciliation work.
    expect(timerFiles).toEqual(["src/infrastructure/scheduling/InProcessJobs.ts", "src/presentation/notifications/NotificationBell.tsx"]);
  });
});
