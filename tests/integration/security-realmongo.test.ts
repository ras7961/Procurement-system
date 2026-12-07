import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoCredentialStateRepository } from "@/repositories/MongoCredentialStateRepository";
import { LOGIN_ATTEMPTS_COLLECTION, MongoLoginAttemptRepository } from "@/repositories/MongoLoginAttemptRepository";
import { LOGIN_ATTEMPT_POLICY } from "@/usecases/authentication/LoginUseCase";

/** REAL MongoDB tests for the Stage 11 repositories. Skipped (never reported as passed) unless a MONGODB_TEST_* server is named. */
const URI = process.env.MONGODB_TEST_STANDALONE_URI?.trim() || process.env.MONGODB_TEST_REPLICA_URI?.trim() || null;
console.info(`[integration] Security repository tests: ${URI ? "AVAILABLE" : "none (SKIPPED)"}`);

let connection: MongoDBConnection | null = null;
afterAll(async () => { if (connection) { await (await connection.getDatabase()).dropDatabase(); await connection.closeConnection(); } });
const open = () => {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: URI!, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  return connection;
};
const T0 = new Date("2026-06-01T10:00:00Z");
const at = (s: number) => new Date(T0.getTime() + s * 1000);

describe.skipIf(URI === null)("MongoLoginAttemptRepository on a real MongoDB", () => {
  it("counts to the limit, locks, unlocks after the lock time, and reset clears it", async () => {
    const r = new MongoLoginAttemptRepository(open());
    const p = LOGIN_ATTEMPT_POLICY;
    for (let i = 0; i < p.maxFailures - 1; i += 1) expect(await r.recordFailure("A@Example.com", at(i), p)).toBeNull();
    const until = await r.recordFailure("a@example.com ", at(10), p); // same key: case and spaces ignored
    expect(until).not.toBeNull();
    expect((await r.getLockedUntil("a@example.com", at(11)))?.getTime()).toBe(until!.getTime());
    expect(await r.getLockedUntil("a@example.com", new Date(until!.getTime() + 1))).toBeNull();
    expect(await r.getLockedUntil("other@example.com", at(11))).toBeNull();
    await r.reset("a@example.com");
    expect(await r.getLockedUntil("a@example.com", at(11))).toBeNull();
    expect(await r.recordFailure("a@example.com", at(12), p)).toBeNull(); // count restarted
  });
  it("failures outside the window start a new count", async () => {
    const r = new MongoLoginAttemptRepository(open());
    const p = LOGIN_ATTEMPT_POLICY;
    for (let i = 0; i < 4; i += 1) await r.recordFailure("w@example.com", at(i), p);
    expect(await r.recordFailure("w@example.com", at(p.windowMs / 1000 + 100), p)).toBeNull();
  });
  it("concurrent wrong guesses are ALL counted (atomic), so parallel requests cannot dodge the limit", async () => {
    const r = new MongoLoginAttemptRepository(open());
    const p = LOGIN_ATTEMPT_POLICY;
    const results = await Promise.all(Array.from({ length: p.maxFailures }, () => r.recordFailure("race@example.com", at(0), p)));
    expect(results.filter((x) => x !== null).length).toBeGreaterThanOrEqual(1);
    expect(await r.getLockedUntil("race@example.com", at(1))).not.toBeNull();
  });
  it("stores a hash of the e-mail, never the address, and has a TTL index", async () => {
    const c = open();
    const r = new MongoLoginAttemptRepository(c);
    await r.recordFailure("secret.person@example.com", at(0), LOGIN_ATTEMPT_POLICY);
    const collection = (await c.getDatabase()).collection(LOGIN_ATTEMPTS_COLLECTION);
    const docs = await collection.find({}).toArray();
    expect(docs).toHaveLength(1);
    expect(JSON.stringify(docs)).not.toContain("secret.person");
    expect(String(docs[0]!._id)).toMatch(/^[0-9a-f]{64}$/);
    const ttl = (await collection.indexes()).find((i) => i.name === "expireAt_ttl");
    expect(ttl?.expireAfterSeconds).toBe(0);
  });
});

describe.skipIf(URI === null)("MongoCredentialStateRepository on a real MongoDB", () => {
  it("returns the default for an unknown user, saves, and overwrites", async () => {
    const r = new MongoCredentialStateRepository(open());
    expect(await r.get("u1")).toEqual({ mustChangePassword: false, sessionsValidFrom: null });
    await r.save("u1", { mustChangePassword: true, sessionsValidFrom: at(5) });
    expect(await r.get("u1")).toEqual({ mustChangePassword: true, sessionsValidFrom: at(5) });
    await r.save("u1", { mustChangePassword: false, sessionsValidFrom: at(9) });
    expect(await r.get("u1")).toEqual({ mustChangePassword: false, sessionsValidFrom: at(9) });
    expect(await r.get("u2")).toEqual({ mustChangePassword: false, sessionsValidFrom: null });
  });
});
