import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContainer } from "@/infrastructure/container";
import { resolveDemoDatabase } from "@/infrastructure/configuration/DemoDatabaseGuard";
import { ADMIN, ALL_PEOPLE, TENDERS } from "../../scripts/demo/data";
import { InProcessApi } from "../../scripts/demo/inProcessApi";
import { inspectDemoDatabase, resetDemoDatabase, seedDemoDatabase } from "../../scripts/demo/seeder";

/**
 * REAL MongoDB isolation and integrity tests for the Stage 10.2 demo seeder. Run only against a server named by MONGODB_TEST_REPLICA_URI
 * and SKIPPED otherwise (never reported as passed). Every database here is throw-away; a "sentinel" database with a non-demo name and a
 * second demo-named database sit on the same server and must be left completely untouched by seed, re-seed and reset.
 */
const URI = process.env.MONGODB_TEST_REPLICA_URI?.trim() || null;
console.info(`[integration] Demo seed tests: ${URI ? "AVAILABLE" : "none (SKIPPED)"}`);

const PASSWORD = "Quiet-Harbour-4827";
const suffix = randomBytes(5).toString("hex");
const DEMO_DB = `procurement_demo_t${suffix}`;
const OTHER_DEMO_DB = `procurement_demo_o${suffix}`;
const SENTINEL_DB = `procurement_sentinel_${suffix}`;
const lines: string[] = [];

describe.skipIf(URI === null)("demo seeding on a real MongoDB", () => {
  let client: MongoClient;
  const settings = { uri: URI ?? "", dbName: DEMO_DB };
  const count = async (db: string, collection: string) => client.db(db).collection(collection).countDocuments();

  beforeAll(async () => {
    client = await MongoClient.connect(settings.uri);
    await client.db(SENTINEL_DB).collection("keepme").insertMany([{ _id: "a" }, { _id: "b" }] as never);
    await client.db(OTHER_DEMO_DB).collection("keepme").insertOne({ _id: "other" } as never);
  });
  afterAll(async () => {
    for (const db of [DEMO_DB, OTHER_DEMO_DB, SENTINEL_DB]) await client.db(db).dropDatabase();
    await client.close();
  });

  it("the guard accepts the test demo name and refuses the sentinel name", () => {
    expect(resolveDemoDatabase({ MONGODB_DEMO_URI: settings.uri, MONGODB_DEMO_DB_NAME: DEMO_DB }).ok).toBe(true);
    expect(resolveDemoDatabase({ MONGODB_DEMO_URI: settings.uri, MONGODB_DEMO_DB_NAME: SENTINEL_DB }).ok).toBe(false);
  });

  it("refuses to open a database whose name is not a demo name, without touching it", async () => {
    await expect(resetDemoDatabase({ uri: settings.uri, dbName: SENTINEL_DB }, () => undefined)).rejects.toThrow(/not the validated demo database/);
    await expect(seedDemoDatabase({ uri: settings.uri, dbName: SENTINEL_DB }, PASSWORD, () => undefined)).rejects.toThrow(/not the validated demo database/);
    expect(await count(SENTINEL_DB, "keepme")).toBe(2);
    expect((await client.db(SENTINEL_DB).listCollections().toArray()).map((c) => c.name)).toEqual(["keepme"]);
  });

  it("seeds an empty demo database through the application's own workflow", async () => {
    expect(await inspectDemoDatabase(settings)).toBe("empty");
    const summary = await seedDemoDatabase(settings, PASSWORD, (line) => lines.push(line));
    expect(summary).toEqual({ outcome: "seeded", users: ALL_PEOPLE.length, tenders: TENDERS.length });
    expect(await inspectDemoDatabase(settings)).toBe("seeded");
  }, 240_000);

  it("is idempotent: a second run changes nothing", async () => {
    const before = await client.db(DEMO_DB).listCollections().toArray();
    const counts = await Promise.all(before.map((c) => count(DEMO_DB, c.name)));
    const summary = await seedDemoDatabase(settings, PASSWORD, () => undefined);
    expect(summary.outcome).toBe("already-seeded");
    expect(await Promise.all(before.map((c) => count(DEMO_DB, c.name)))).toEqual(counts);
  }, 60_000);

  it("seeded the required accounts, states and procurement data", async () => {
    const db = client.db(DEMO_DB);
    const roles = new Map((await db.collection("roles").find().toArray()).map((r) => [String(r._id), String(r.roleName)]));
    const users = await db.collection("users").find().toArray();
    const byRole = (name: string) => users.filter((u) => roles.get(String(u.roleId)) === name);
    expect(byRole("Administrator")).toHaveLength(1);
    expect(byRole("Procurement Broker").length).toBeGreaterThanOrEqual(2);
    expect(byRole("Supplier").length).toBeGreaterThanOrEqual(5);
    expect(byRole("Evaluation Committee").filter((u) => u.status === "Active").length).toBeGreaterThanOrEqual(3);
    expect(new Set(users.map((u) => u.status))).toEqual(new Set(["Active", "Pending", "Suspended", "Inactive"]));
    expect(roles.size).toBe(4); // no new roles

    const tenderStatuses = new Set((await db.collection("tenders").find().toArray()).map((t) => t.status));
    for (const status of ["Draft", "Published", "Closed", "Awarded", "Cancelled"]) expect(tenderStatuses.has(status)).toBe(true);
    const awardStatuses = new Set((await db.collection("awards").find().toArray()).map((a) => a.status));
    for (const status of ["PendingApproval", "Approved", "ReturnedForReevaluation", "Rejected"]) expect(awardStatuses.has(status)).toBe(true);
    const bidStatuses = new Set((await db.collection("bids").find().toArray()).map((b) => b.status));
    expect(bidStatuses.has("Withdrawn")).toBe(true);
    expect(bidStatuses.has("Submitted")).toBe(true);
    expect(await count(DEMO_DB, "evaluations")).toBeGreaterThan(0);
    expect(await count(DEMO_DB, "evaluationReports")).toBeGreaterThan(0);
    expect(await count(DEMO_DB, "contractMilestones")).toBe(3);
    expect(await count(DEMO_DB, "contractAmendments")).toBe(1);
    expect(await count(DEMO_DB, "supplierPerformance")).toBeGreaterThanOrEqual(2);
    expect(await count(DEMO_DB, "notifications")).toBeGreaterThan(0);
    expect(await count(DEMO_DB, "reevaluations")).toBeGreaterThanOrEqual(1);
    expect(await count(DEMO_DB, "awardDecisions")).toBeGreaterThanOrEqual(3);
  });

  it("keeps the data consistent (links, uniqueness, hashed passwords, synthetic addresses)", async () => {
    const db = client.db(DEMO_DB);
    const tenderIds = new Set((await db.collection("tenders").find().toArray()).map((t) => String(t._id)));
    const awards = await db.collection("awards").find().toArray();
    for (const award of awards) expect(tenderIds.has(String(award.tenderId))).toBe(true);
    for (const bid of await db.collection("bids").find().toArray()) expect(tenderIds.has(String(bid.tenderId))).toBe(true);
    const approved = new Set(awards.filter((a) => a.status === "Approved").map((a) => String(a._id)));
    const contracts = await db.collection("contracts").find().toArray();
    expect(contracts).toHaveLength(1);
    for (const contract of contracts) expect(approved.has(String(contract.awardId))).toBe(true);
    const users = await db.collection("users").find().toArray();
    expect(new Set(users.map((u) => u.email)).size).toBe(users.length);
    for (const user of users) {
      expect(String(user.email)).toMatch(/@demo\.test$/);
      expect(String(user.passwordHash)).toMatch(/^\$argon2/);
      expect(JSON.stringify(user)).not.toContain(PASSWORD);
    }
    expect(JSON.stringify(lines)).not.toContain(PASSWORD);
  });

  it("lets the right accounts sign in, refuses the others, and enforces roles", async () => {
    const container = createContainer({ NODE_ENV: "development", MONGODB_URI: settings.uri, MONGODB_DB_NAME: DEMO_DB, JWT_SECRET: randomBytes(32).toString("hex"), APP_ORIGIN: "http://localhost:3000", LOG_LEVEL: "error" });
    const key = Symbol.for("procurement-system.container");
    (globalThis as unknown as Record<symbol, unknown>)[key] = container;
    try {
      const api = new InProcessApi("http://localhost:3000");
      const status = async (who: string) => (await api.call(who, "POST", "/auth/login", { email: ALL_PEOPLE.find((p) => p.key === who)!.email, password: PASSWORD })).status;
      for (const who of ["admin", "broker1", "broker2", "supplier1", "supplier5", "committee1", "committee4"]) expect(await status(who)).toBe(200);
      for (const who of ["supplier6", "supplier7", "committee5"]) expect(await status(who)).not.toBe(200); // Pending, Suspended, Inactive
      expect((await api.call("supplier1", "POST", "/auth/login", { email: ADMIN.email, password: "Wrong-Password-0000" })).status).toBeGreaterThanOrEqual(400);

      expect((await api.call("supplier1", "GET", "/users")).status).toBe(403); // a supplier cannot list users
      expect((await api.call("committee1", "POST", "/tenders", { title: "x" })).status).toBeGreaterThanOrEqual(400);
      expect((await api.call("admin", "GET", "/users")).status).toBe(200);
    } finally {
      delete (globalThis as unknown as Record<symbol, unknown>)[key];
      await container.mongoDB.closeConnection();
    }
  }, 60_000);

  it("refuses to re-seed over data the seeder did not create", async () => {
    await client.db(DEMO_DB).collection("demo_seed_state").deleteMany({});
    expect(await inspectDemoDatabase(settings)).toBe("partial");
    await expect(seedDemoDatabase(settings, PASSWORD, () => undefined)).rejects.toThrow(/run the reset command/);
  }, 60_000);

  it("reset drops only the demo database's collections and can seed again", async () => {
    await resetDemoDatabase(settings, () => undefined);
    expect(await client.db(DEMO_DB).listCollections().toArray()).toHaveLength(0);
    expect(await inspectDemoDatabase(settings)).toBe("empty");
    // the sentinel and the other demo-named database were never touched by seed, re-seed, refusal or reset
    expect(await count(SENTINEL_DB, "keepme")).toBe(2);
    expect(await count(OTHER_DEMO_DB, "keepme")).toBe(1);
    expect((await client.db(SENTINEL_DB).listCollections().toArray()).map((c) => c.name)).toEqual(["keepme"]);
  }, 60_000);
});
