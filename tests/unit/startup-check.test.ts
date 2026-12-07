import { describe, expect, it, vi } from "vitest";
import { evaluateStartup } from "@/infrastructure/startup/StartupCheck";
import { registerGracefulShutdown } from "@/infrastructure/startup/GracefulShutdown";
import { jobSettingsFrom, startInProcessJobs, stopInProcessJobs } from "@/infrastructure/scheduling/InProcessJobs";

const SECRET = "Zk3p9Qw8Lm2Xv7Ra5Ty1Hn6Bc4Df0GsJu-_q8W2e9R4t6";
const prod = { NODE_ENV: "production", MONGODB_URI: "mongodb://user:pw-not-printed@db.internal:27017", MONGODB_DB_NAME: "procurement_prod_x", JWT_SECRET: SECRET, APP_ORIGIN: "https://procure.example.org" };

describe("Stage 26 start-up check", () => {
  it("accepts a complete production configuration (AI and award administrators only warn)", () => {
    const r = evaluateStartup(prod);
    expect(r.production).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/AWARD_AUTHORITY_ADMIN_USER_IDS/);
    expect(r.warnings.join(" ")).toMatch(/AI assistant/);
  });
  it("reports missing required settings by name and never echoes values", () => {
    const r = evaluateStartup({ NODE_ENV: "production", MONGODB_URI: "mongodb://user:pw-not-printed@h:1" });
    const text = r.problems.join("\n");
    expect(text).toMatch(/MONGODB_DB_NAME/);
    expect(text).toMatch(/JWT_SECRET/);
    expect(text).toMatch(/APP_ORIGIN/);
    expect(text).not.toContain("pw-not-printed");
  });
  it("rejects a placeholder secret, a plain-http public origin and demo mode in production", () => {
    expect(evaluateStartup({ ...prod, JWT_SECRET: "change-me-change-me-change-me-change-me" }).problems.join()).toMatch(/JWT_SECRET/);
    expect(evaluateStartup({ ...prod, APP_ORIGIN: "http://procure.example.org" }).problems.join()).toMatch(/https/);
    expect(evaluateStartup({ ...prod, PROCUREMENT_DEMO_MODE: "1" }).problems.join()).toMatch(/PROCUREMENT_DEMO_MODE/);
  });
  it("allows a loopback http origin for a local production run", () => {
    expect(evaluateStartup({ ...prod, APP_ORIGIN: "http://localhost:3200" }).problems).toEqual([]);
  });
  it("rejects a relative document storage directory", () => {
    expect(evaluateStartup({ ...prod, DOCUMENT_STORAGE_DIR: "relative/dir" }).problems.join()).toMatch(/DOCUMENT_STORAGE_DIR/);
  });
  it("does not require production-only settings in development", () => {
    const r = evaluateStartup({ NODE_ENV: "development", MONGODB_URI: "mongodb://127.0.0.1:27017", MONGODB_DB_NAME: "procurement_dev_x" });
    expect(r.production).toBe(false);
    expect(r.problems).toEqual([]);
  });
});

describe("Stage 26 shutdown helpers", () => {
  it("stopInProcessJobs clears the job loop so it can be started again", () => {
    const targets = { tenderAutoCloser: { closeExpiredTenders: async () => 0 }, notificationRunner: { run: async () => ({}) } };
    const settings = { ...jobSettingsFrom({}), enabled: true };
    expect(startInProcessJobs(() => targets, settings, () => undefined)).toBe("started");
    expect(startInProcessJobs(() => targets, settings, () => undefined)).toBe("already-started");
    stopInProcessJobs();
    expect(startInProcessJobs(() => targets, settings, () => undefined)).toBe("started");
    stopInProcessJobs();
  });
  it("graceful shutdown registers once and closes the database on SIGTERM", async () => {
    const close = vi.fn(async () => undefined);
    const stop = vi.fn();
    const logs: string[] = [];
    const before = process.listenerCount("SIGTERM");
    expect(registerGracefulShutdown({ stopJobs: stop, closeDatabase: close }, (m) => logs.push(m))).toBe(true);
    expect(registerGracefulShutdown({ stopJobs: stop, closeDatabase: close }, (m) => logs.push(m))).toBe(false);
    expect(process.listenerCount("SIGTERM")).toBe(before + 1);
    process.emit("SIGTERM");
    await new Promise((r) => setTimeout(r, 20));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(logs.join(" ")).toContain("done");
  });
});
