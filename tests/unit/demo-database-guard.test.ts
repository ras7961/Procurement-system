import { describe, expect, it } from "vitest";
import { isResetConfirmed, mongoHosts, resolveDemoDatabase, validateSeedPassword } from "@/infrastructure/configuration/DemoDatabaseGuard";

const good = { MONGODB_DEMO_URI: "mongodb://127.0.0.1:27017", MONGODB_DEMO_DB_NAME: "procurement_demo" };
const problemsOf = (env: Record<string, string | undefined>) => {
  const result = resolveDemoDatabase(env);
  return result.ok ? [] : result.problems;
};

describe("resolveDemoDatabase (Stage 10.2 safeguards)", () => {
  it("accepts an explicit local demo database", () => {
    expect(resolveDemoDatabase(good)).toEqual({ ok: true, settings: { uri: good.MONGODB_DEMO_URI, dbName: "procurement_demo" } });
    expect(resolveDemoDatabase({ ...good, MONGODB_DEMO_DB_NAME: "procurement_demo_ui_2026" }).ok).toBe(true);
  });

  it("never falls back to the normal MONGODB_URI / MONGODB_DB_NAME", () => {
    const joined = problemsOf({ MONGODB_URI: "mongodb://127.0.0.1:27017", MONGODB_DB_NAME: "procurement_demo" }).join(" ");
    expect(joined).toMatch(/MONGODB_DEMO_URI is required/);
    expect(joined).toMatch(/MONGODB_DEMO_DB_NAME is required/);
  });

  it.each(["procurement", "procurement_dev", "procurement_prod", "production", "admin", "local", "test", "PROCUREMENT_DEMO", "procurement_demo_", "procurement_demo-x", "procurement_demo_a_b_c_d", "demo", "procurement_demo_" + "x".repeat(21)])(
    "refuses the database name %s",
    (name) => {
      expect(problemsOf({ ...good, MONGODB_DEMO_DB_NAME: name }).length).toBeGreaterThan(0);
    },
  );

  it("refuses production and a name equal to the normal database", () => {
    expect(problemsOf({ ...good, NODE_ENV: "production" }).join(" ")).toMatch(/production/);
    expect(problemsOf({ ...good, MONGODB_DB_NAME: "procurement_demo" }).join(" ")).toMatch(/same as the normal/);
  });

  it("refuses remote hosts unless that is deliberately allowed", () => {
    const remote = { ...good, MONGODB_DEMO_URI: "mongodb+srv://user:secret@cluster0.example.net/db" };
    expect(problemsOf(remote).join(" ")).toMatch(/non-local host/);
    expect(resolveDemoDatabase({ ...remote, DEMO_ALLOW_REMOTE_HOST: "yes" }).ok).toBe(true);
    expect(problemsOf({ ...good, MONGODB_DEMO_URI: "mongodb://127.0.0.1:27017,db.example.net:27017" }).join(" ")).toMatch(/non-local host/);
  });

  it("never echoes the connection string, credentials or database value in a message", () => {
    const text = problemsOf({ MONGODB_DEMO_URI: "mongodb://alice:hunter2@db.example.net:27017/x", MONGODB_DEMO_DB_NAME: "Prod-DB", NODE_ENV: "production" }).join(" ");
    expect(text).not.toMatch(/hunter2|alice|db\.example\.net|Prod-DB/);
  });

  it("parses hosts without credentials", () => {
    expect(mongoHosts("mongodb://u:p@a.example:1,b.example:2/db?x=1")).toEqual(["a.example", "b.example"]);
    expect(mongoHosts("not-a-uri")).toEqual([]);
  });
});

describe("validateSeedPassword", () => {
  it("requires a password from the environment, long enough and not obviously weak", () => {
    expect(validateSeedPassword({}).join(" ")).toMatch(/required/);
    expect(validateSeedPassword({ DEMO_SEED_PASSWORD: "short" }).join(" ")).toMatch(/at least 12/);
    expect(validateSeedPassword({ DEMO_SEED_PASSWORD: "Password12345" }).join(" ")).toMatch(/easy to guess/);
    expect(validateSeedPassword({ DEMO_SEED_PASSWORD: "aaaaaaaaaaaaaa" }).join(" ")).toMatch(/easy to guess/);
    expect(validateSeedPassword({ DEMO_SEED_PASSWORD: "Quiet-Harbour-4827" })).toEqual([]);
  });

  it("never echoes the password in a message", () => {
    expect(validateSeedPassword({ DEMO_SEED_PASSWORD: "short" }).join(" ")).not.toContain("short\"");
  });
});

describe("isResetConfirmed", () => {
  it("needs the exact database name in --confirm-reset", () => {
    expect(isResetConfirmed(["--reset"], "procurement_demo")).toBe(false);
    expect(isResetConfirmed(["--reset", "--confirm-reset=other"], "procurement_demo")).toBe(false);
    expect(isResetConfirmed(["--reset", "--confirm-reset"], "procurement_demo")).toBe(false);
    expect(isResetConfirmed(["--reset", "--confirm-reset=procurement_demo"], "procurement_demo")).toBe(true);
  });
});
