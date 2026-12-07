import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Award } from "@/entities/Award";
import { AwardDecision } from "@/entities/AwardDecision";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoAwardDecisionRepository } from "@/repositories/MongoAwardDecisionRepository";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { TENDER_NOW, catchAsyncError } from "../support/fixtures";
import { withFaults, type Faults } from "../support/mongoFaults";

/**
 * REAL MongoDB tests for Stage 6C persistence: indexes, duplicate-key translation, real transactions (replica set), the standalone
 * decision-first fallback and its recovery. They run only against servers named by environment variables and are SKIPPED otherwise
 * (never reported as passed):
 *   MONGODB_TEST_REPLICA_URI     a replica set (or mongos): transactions available
 *   MONGODB_TEST_STANDALONE_URI  a standalone mongod: no transactions
 * Only throw-away databases with random names are created and dropped.
 * Faults ("the process died here") are injected by wrapping the REAL collections so that one chosen write throws once.
 */
const REPLICA = process.env.MONGODB_TEST_REPLICA_URI?.trim() || null;
const STANDALONE = process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null;
console.info(`[integration] Award decision tests: replica set ${REPLICA ? "AVAILABLE" : "none (SKIPPED)"}, standalone ${STANDALONE ? "AVAILABLE" : "none (SKIPPED)"}`);

const NOW = new Date(TENDER_NOW.getTime() + 3_600_000);
const open: MongoDBConnection[] = [];
afterAll(async () => {
  for (const c of open) {
    await (await c.getDatabase()).dropDatabase();
    await c.closeConnection();
  }
});

function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}

let counter = 0;
async function seed(connection: MongoDBConnection, faults: Faults = {}) {
  counter += 1;
  const id = `${counter}-${randomBytes(3).toString("hex")}`;
  const faulty = withFaults(connection, faults);
  const awards = new MongoAwardRepository(faulty);
  const repo = new MongoAwardDecisionRepository(faulty);
  const award = await awards.create(Award.create({ awardId: `a-${id}`, tenderId: `t-${id}`, evaluationReportId: `r-${id}`, recommendedBidId: `b-${id}`, selectedSupplierId: `s-${id}`, createdBy: "system", now: TENDER_NOW }));
  const db = await connection.getDatabase();
  await db.collection("tenders").insertOne({ _id: `t-${id}` as never, status: "Closed" });
  const decide = (decision: "Approved" | "Rejected" | "ReturnedForReevaluation" = "Approved") => {
    const before = Award.restore(award.toProps());
    const record = AwardDecision.record({ decisionId: `d-${decision}-${randomBytes(3).toString("hex")}`, awardBefore: before, decision, decidedBy: "official-1", now: NOW, justification: "Because." });
    const next = Award.restore(award.toProps());
    next.applyDecision(decision, NOW);
    return { award: next, expectedVersion: 1, decision: record, awardTender: decision === "Approved" };
  };
  const state = async () => ({
    award: (await db.collection("awards").findOne({ _id: award.awardId as never }))!,
    decisions: await db.collection("awardDecisions").find({ awardId: award.awardId }).toArray(),
    tender: (await db.collection("tenders").findOne({ _id: `t-${id}` as never }))!,
  });
  return { id, award, awards, repo, decide, state, db };
}
/** The invariant that makes interruptions safe. */
function expectSafe(s: Awaited<ReturnType<Awaited<ReturnType<typeof seed>>["state"]>>) {
  if (s.award.status !== "PendingApproval") expect(s.decisions).toHaveLength(1);
  if (s.tender.status === "Awarded") {
    expect(s.award.status).toBe("Approved");
    expect(s.decisions).toHaveLength(1);
  }
}

describe.skipIf(!REPLICA)("real MongoDB REPLICA SET: transactions and indexes", () => {
  const connection = REPLICA ? connect(REPLICA) : (null as never);

  it("reports transaction support, and the real indexes exist with the expected uniqueness", async () => {
    expect(await connection.supportsTransactions()).toBe(true);
    const s = await seed(connection);
    await s.repo.findByAwardId(s.award.awardId);
    const awardIdx = await s.db.collection("awards").indexes();
    const decisionIdx = await s.db.collection("awardDecisions").indexes();
    expect(awardIdx.find((i) => i.name === "evaluationReportId_unique")).toMatchObject({ unique: true, key: { evaluationReportId: 1 } });
    expect(awardIdx.find((i) => i.name === "tenderId_pending_unique")).toMatchObject({ unique: true, partialFilterExpression: { status: "PendingApproval" } });
    expect(decisionIdx.find((i) => i.name === "awardId_unique")).toMatchObject({ unique: true, key: { awardId: 1 } });
  });
  it("translates REAL duplicate-key errors: a second pending award per tender and a second award per report", async () => {
    const s = await seed(connection);
    const same = (over: object) => Award.create({ awardId: `x-${randomBytes(3).toString("hex")}`, tenderId: s.award.tenderId, evaluationReportId: s.award.evaluationReportId, recommendedBidId: "b", selectedSupplierId: "s", createdBy: "system", now: NOW, ...over });
    expect(await catchAsyncError(() => s.awards.create(same({ evaluationReportId: "other-report" })))).toMatchObject({ code: "DUPLICATE_AWARD" }); // pending index
    await s.repo.record(s.decide("Rejected")); // no longer pending, but the report is still taken
    expect(await catchAsyncError(() => s.awards.create(same({})))).toMatchObject({ code: "DUPLICATE_AWARD" }); // report index
  });
  it("approves inside ONE real transaction (atomic: true) and the data is all there", async () => {
    const s = await seed(connection);
    const out = await s.repo.record(s.decide("Approved"));
    expect(out).toMatchObject({ atomic: true, tenderAwarded: true });
    const st = await s.state();
    expect(st.award).toMatchObject({ status: "Approved", version: 2 });
    expect(st.decisions).toHaveLength(1);
    expect(st.tender.status).toBe("Awarded");
  });
  it("rejection and return leave the tender Closed", async () => {
    for (const d of ["Rejected", "ReturnedForReevaluation"] as const) {
      const s = await seed(connection);
      await s.repo.record(s.decide(d));
      expect((await s.state()).tender.status).toBe("Closed");
    }
  });
  it("REALLY rolls back award and decision when the tender is no longer Closed", async () => {
    const s = await seed(connection);
    await s.db.collection("tenders").updateOne({ _id: `t-${s.id}` as never }, { $set: { status: "Cancelled" } });
    expect(await catchAsyncError(() => s.repo.record(s.decide("Approved")))).toMatchObject({ code: "AWARD_INCONSISTENT" });
    const st = await s.state();
    expect(st.award).toMatchObject({ status: "PendingApproval", version: 1 });
    expect(st.decisions).toHaveLength(0);
    expect(st.tender.status).toBe("Cancelled");
  });
  for (const target of ["awards", "tenders"]) {
    it(`REALLY rolls back everything when a write to ${target} fails mid-transaction`, async () => {
      const faults: Faults = {};
      const s = await seed(connection, faults);
      faults[target] = new Error("injected failure inside the transaction");
      await expect(s.repo.record(s.decide("Approved"))).rejects.toBeDefined();
      const st = await s.state();
      expect(st.award).toMatchObject({ status: "PendingApproval", version: 1 });
      expect(st.decisions).toHaveLength(0);
      expect(st.tender.status).toBe("Closed");
    });
  }
  it("lets exactly one of two simultaneous decisions win, repeatedly, and keeps tender and award consistent", async () => {
    for (let i = 0; i < 5; i += 1) {
      const s = await seed(connection);
      const results = await Promise.allSettled([s.repo.record(s.decide("Approved")), s.repo.record(s.decide("Rejected"))]);
      expect(results.filter((r) => r.status === "fulfilled"), JSON.stringify(results.map((r) => r.status === "rejected" ? String(r.reason) : "ok"))).toHaveLength(1);
      const st = await s.state();
      expect(st.decisions).toHaveLength(1);
      expect(st.award.status).toBe(st.decisions[0]!.decision);
      expect(st.tender.status).toBe(st.award.status === "Approved" ? "Awarded" : "Closed");
    }
  });
});

describe.skipIf(!STANDALONE)("real STANDALONE MongoDB: decision-first fallback and recovery (no transactions)", () => {
  const connection = STANDALONE ? connect(STANDALONE) : (null as never);

  it("reports NO transaction support and says so honestly (atomic: false)", async () => {
    expect(await connection.supportsTransactions()).toBe(false);
    const s = await seed(connection);
    const out = await s.repo.record(s.decide("Approved"));
    expect(out).toMatchObject({ atomic: false, tenderAwarded: true });
    const st = await s.state();
    expect(st.award).toMatchObject({ status: "Approved", version: 2 });
    expect(st.tender.status).toBe("Awarded");
    expectSafe(st);
  });
  it("crash right after the decision is stored: a decided award never exists without its decision, and reconcile completes it", async () => {
    const faults: Faults = {};
    const s = await seed(connection, faults);
    faults.awards = new Error("process died after the claim");
    expect(await catchAsyncError(() => s.repo.record(s.decide("Approved")))).toMatchObject({ code: "AWARD_APPROVAL_INCOMPLETE" });
    let st = await s.state();
    expect(st.decisions).toHaveLength(1);
    expect(st.award.status).toBe("PendingApproval");
    expect(st.tender.status).toBe("Closed");
    expectSafe(st);
    expect(await s.repo.reconcile(s.award.awardId)).toEqual({ awardId: s.award.awardId, repaired: ["award", "tender"], consistent: true });
    st = await s.state();
    expect(st.award).toMatchObject({ status: "Approved", version: 2 });
    expect(st.tender.status).toBe("Awarded");
    expectSafe(st);
    expect(await s.repo.reconcile(s.award.awardId)).toMatchObject({ repaired: [], consistent: true });
  });
  it("crash after the award update but before the tender update is completed by reconcile", async () => {
    const faults: Faults = {};
    const s = await seed(connection, faults);
    faults.tenders = new Error("process died before the tender step");
    expect(await catchAsyncError(() => s.repo.record(s.decide("Approved")))).toMatchObject({ code: "AWARD_APPROVAL_INCOMPLETE" });
    let st = await s.state();
    expect(st).toMatchObject({ award: { status: "Approved" }, tender: { status: "Closed" } });
    expectSafe(st);
    expect(await s.repo.reconcile(s.award.awardId)).toMatchObject({ repaired: ["tender"], consistent: true });
    st = await s.state();
    expect(st.tender.status).toBe("Awarded");
  });
  for (const [crashAt, expected] of [["awards", { award: "PendingApproval", tender: "Closed", repaired: ["award", "tender"] }], ["tenders", { award: "Approved", tender: "Closed", repaired: ["tender"] }]] as const) {
    it(`REAL process kill (SIGKILL) before the ${crashAt} write: state is safe, and reconcile completes the approval`, async () => {
      const s = await seed(connection);
      const run = spawnSync(process.execPath, ["node_modules/vite-node/vite-node.mjs", "--config", "vitest.config.ts", "tests/support/awardCrashChild.ts"], {
        env: { ...process.env, CRASH_URI: STANDALONE!, CRASH_DB: (await s.db).databaseName, CRASH_AWARD: s.award.awardId, CRASH_DECISION: "Approved", CRASH_AT: crashAt },
        encoding: "utf8", timeout: 60_000,
      });
      expect(run.signal, `child should have been killed, stderr: ${run.stderr}`).toBe("SIGKILL");
      let st = await s.state();
      expect(st.decisions).toHaveLength(1);
      expect(st).toMatchObject({ award: { status: expected.award }, tender: { status: expected.tender } });
      expectSafe(st);
      expect(await s.repo.reconcile(s.award.awardId)).toMatchObject({ repaired: expected.repaired, consistent: true });
      st = await s.state();
      expect(st).toMatchObject({ award: { status: "Approved", version: 2 }, tender: { status: "Awarded" } });
    });
  }
  it("an interrupted rejection completes without touching the tender", async () => {
    const faults: Faults = {};
    const s = await seed(connection, faults);
    faults.awards = new Error("process died");
    await expect(s.repo.record(s.decide("Rejected"))).rejects.toBeDefined();
    expect(await s.repo.reconcile(s.award.awardId)).toMatchObject({ repaired: ["award"], consistent: true });
    const st = await s.state();
    expect(st).toMatchObject({ award: { status: "Rejected" }, tender: { status: "Closed" } });
  });
  it("a second decider colliding with an interrupted decision completes it and is refused; the FIRST decision stands", async () => {
    const faults: Faults = {};
    const s = await seed(connection, faults);
    faults.awards = new Error("process died");
    await expect(s.repo.record(s.decide("Approved"))).rejects.toBeDefined();
    expect(await catchAsyncError(() => s.repo.record(s.decide("Rejected")))).toMatchObject({ code: "DUPLICATE_AWARD_DECISION" });
    const st = await s.state();
    expect(st).toMatchObject({ award: { status: "Approved" }, tender: { status: "Awarded" } });
    expect(st.decisions).toHaveLength(1);
    expect(st.decisions[0]).toMatchObject({ decision: "Approved" });
  });
  it("lets exactly one of two simultaneous decisions win on a real standalone server, repeatedly", async () => {
    for (let i = 0; i < 10; i += 1) {
      const s = await seed(connection);
      const results = await Promise.allSettled([s.repo.record(s.decide("Approved")), s.repo.record(s.decide("Rejected"))]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      // A loser that collided mid-flight may have completed the winner's effects; either way the end state must be complete and safe.
      await s.repo.reconcile(s.award.awardId);
      const st = await s.state();
      expect(st.decisions).toHaveLength(1);
      expect(st.award.status).toBe(st.decisions[0]!.decision);
      expect(st.tender.status).toBe(st.award.status === "Approved" ? "Awarded" : "Closed");
      expectSafe(st);
    }
  });
  it("two reconcilers at once on a real server apply the effects once", async () => {
    const faults: Faults = {};
    const s = await seed(connection, faults);
    faults.awards = new Error("process died");
    await expect(s.repo.record(s.decide("Approved"))).rejects.toBeDefined();
    const [a, b] = await Promise.all([s.repo.reconcile(s.award.awardId), s.repo.reconcile(s.award.awardId)]);
    expect(a.consistent && b.consistent).toBe(true);
    expect(await s.state()).toMatchObject({ award: { status: "Approved", version: 2 }, tender: { status: "Awarded" } });
  });
  it("never awards a tender that is no longer Closed, and never repairs from a forged award", async () => {
    const faults: Faults = {};
    const s = await seed(connection, faults);
    faults.awards = new Error("process died");
    await expect(s.repo.record(s.decide("Approved"))).rejects.toBeDefined();
    await s.db.collection("tenders").updateOne({ _id: `t-${s.id}` as never }, { $set: { status: "Cancelled" } });
    expect(await s.repo.reconcile(s.award.awardId)).toMatchObject({ consistent: false, issue: expect.stringContaining("no longer Closed") });
    expect((await s.state()).tender.status).toBe("Cancelled");

    const f = await seed(connection);
    await f.db.collection("awards").updateOne({ _id: f.award.awardId as never }, { $set: { status: "Approved" } });
    expect(await f.repo.reconcile(f.award.awardId)).toMatchObject({ consistent: false, issue: expect.stringContaining("no decision record") });
    expect((await f.state()).tender.status).toBe("Closed");
  });
  it("reconcileAll finds interrupted decisions on a real server", async () => {
    const faults: Faults = {};
    const s = await seed(connection, faults);
    faults.awards = new Error("process died");
    await expect(s.repo.record(s.decide("Approved"))).rejects.toBeDefined();
    const found = await s.repo.reconcileAll();
    expect(found.find((r) => r.awardId === s.award.awardId)).toMatchObject({ repaired: ["award", "tender"], consistent: true });
    expect((await s.state()).tender.status).toBe("Awarded");
  });
});
