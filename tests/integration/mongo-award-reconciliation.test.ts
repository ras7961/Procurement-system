import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Award } from "@/entities/Award";
import { AwardDecision } from "@/entities/AwardDecision";
import { EvaluationReport } from "@/entities/EvaluationReport";
import { Reevaluation } from "@/entities/Reevaluation";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { AwardReconciliationWorker } from "@/infrastructure/scheduling/AwardReconciliationWorker";
import { MongoAwardDecisionRepository } from "@/repositories/MongoAwardDecisionRepository";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { MongoBidRepository } from "@/repositories/MongoBidRepository";
import { MongoEvaluationReportRepository } from "@/repositories/MongoEvaluationReportRepository";
import { MongoReevaluationRepository } from "@/repositories/MongoReevaluationRepository";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { MongoSupplierRepository } from "@/repositories/MongoSupplierRepository";
import { MongoTenderRepository } from "@/repositories/MongoTenderRepository";
import { MongoUserRepository } from "@/repositories/MongoUserRepository";
import { toAwardDocument } from "@/repositories/awardDocumentMapper";
import { generateId } from "@/shared/utilities/uuid";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { AwardReconciliationUseCase } from "@/usecases/award/AwardReconciliationUseCase";
import { PrepareAwardUseCase } from "@/usecases/award/PrepareAwardUseCase";
import { buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { TENDER_NOW } from "../support/fixtures";

/**
 * REAL MongoDB tests for Stage 6G (scheduled award reconciliation). Run only against servers named by
 *   MONGODB_TEST_REPLICA_URI (replica set)   MONGODB_TEST_STANDALONE_URI (standalone)
 * and SKIPPED otherwise (never reported as passed). Each test builds its own throw-away database. Interrupted decisions are produced by
 * storing a real decision through the repository and then putting the award/tender back to the state a crash would have left.
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Award reconciliation tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}

async function world(uri: string) {
  const connection = connect(uri);
  const db = await connection.getDatabase();
  const users = new MongoUserRepository(connection);
  const roles = new MongoRoleRepository(connection);
  await new SeedRolesUseCase(roles).execute();
  const tenders = new MongoTenderRepository(connection);
  const bids = new MongoBidRepository(connection);
  const suppliers = new MongoSupplierRepository(connection);
  const reports = new MongoEvaluationReportRepository(connection);
  const awards = new MongoAwardRepository(connection);
  const decisions = new MongoAwardDecisionRepository(connection);
  const reevaluations = new MongoReevaluationRepository(connection);
  const prepare = new PrepareAwardUseCase({ users, tenders, reports, bids, suppliers }, awards, undefined, () => TENDER_NOW);
  const reconciler = () => new AwardReconciliationUseCase(decisions, awards, reports, reevaluations, prepare, () => TENDER_NOW);
  const repos = { users, roles, tenders, bids, suppliers, reports } as ScenarioRepos;
  const status = async (collection: string, id: string) => ((await db.collection(collection).findOne({ _id: id as never })) as { status?: string } | null)?.status;

  /** A prepared award with a STORED decision whose effects are then rolled back to what a crash would have left. */
  async function crashed(decision: "Approved" | "Rejected" | "ReturnedForReevaluation", leave: "nothing-applied" | "award-applied") {
    const s = await buildAwardScenario(repos, {});
    const prepared = await prepare.prepare(s.tenderId);
    const before = (await awards.findById(prepared.awardId))!;
    const next = Award.restore(before.toProps());
    next.applyDecision(decision, TENDER_NOW);
    await decisions.record({ award: next, expectedVersion: before.version, decision: AwardDecision.record({ decisionId: generateId(), awardBefore: before, decision, decidedBy: "official-1", now: TENDER_NOW, justification: "Reviewed." }), awardTender: decision === "Approved" });
    if (leave === "nothing-applied") await db.collection("awards").updateOne({ _id: prepared.awardId as never }, { $set: { status: "PendingApproval", version: before.version } });
    await db.collection("tenders").updateOne({ _id: s.tenderId as never }, { $set: { status: "Closed" } });
    return { ...s, awardId: prepared.awardId };
  }
  return { connection, db, users, roles, tenders, bids, suppliers, reports, awards, decisions, reevaluations, prepare, reconciler, repos, status, crashed };
}

for (const target of TARGETS) {
  describe.skipIf(!target.uri)(`Stage 6G reconciliation against a real MongoDB (${target.name})`, () => {
    const uri = target.uri ?? "";

    it("candidate discovery finds only interrupted decisions: pending-with-decision and Approved-with-Closed-tender", async () => {
      const w = await world(uri);
      const approvedNothing = await w.crashed("Approved", "nothing-applied");
      const approvedAward = await w.crashed("Approved", "award-applied");
      const rejected = await w.crashed("Rejected", "nothing-applied");
      const healthyPending = await buildAwardScenario(w.repos, {});
      const healthyAward = await w.prepare.prepare(healthyPending.tenderId);
      const done = await buildAwardScenario(w.repos, {}); // an ordinary completed approval is not a candidate
      const doneAward = await w.prepare.prepare(done.tenderId);
      const doneBefore = (await w.awards.findById(doneAward.awardId))!;
      const doneNext = Award.restore(doneBefore.toProps()); doneNext.applyDecision("Approved", TENDER_NOW);
      await w.decisions.record({ award: doneNext, expectedVersion: doneBefore.version, decision: AwardDecision.record({ decisionId: generateId(), awardBefore: doneBefore, decision: "Approved", decidedBy: "o", now: TENDER_NOW, justification: "ok" }), awardTender: true });
      const ids = await w.decisions.findReconciliationCandidates();
      expect(ids.sort()).toEqual([approvedNothing.awardId, approvedAward.awardId, rejected.awardId].sort());
      expect(ids).not.toContain(healthyAward.awardId);
      expect(ids).not.toContain(doneAward.awardId);
      expect(await w.decisions.findReconciliationCandidates(1)).toHaveLength(1);
    });

    it("completes interrupted approvals, rejections and returns; a second run has nothing to do; history is unchanged", async () => {
      const w = await world(uri);
      const a = await w.crashed("Approved", "nothing-applied");
      const b = await w.crashed("Approved", "award-applied");
      const c = await w.crashed("Rejected", "nothing-applied");
      const d = await w.crashed("ReturnedForReevaluation", "nothing-applied");
      const decisionsBefore = JSON.stringify(await Promise.all([a, b, c, d].map(async (x) => (await w.decisions.findByAwardId(x.awardId)).map((y) => y.toJSON()))));
      const reportsBefore = JSON.stringify((await w.reports.findAllByTenderId(a.tenderId)).map((r) => r.toJSON()));
      const run = await w.reconciler().run();
      expect(run).toMatchObject({ decisionsCompleted: 4, reconciled: 4, failed: 0 });
      expect(await w.status("awards", a.awardId)).toBe("Approved");
      expect(await w.status("tenders", a.tenderId)).toBe("Awarded");
      expect(await w.status("awards", b.awardId)).toBe("Approved");
      expect(await w.status("tenders", b.tenderId)).toBe("Awarded");
      expect(await w.status("awards", c.awardId)).toBe("Rejected");
      expect(await w.status("tenders", c.tenderId)).toBe("Closed");
      expect(await w.status("awards", d.awardId)).toBe("ReturnedForReevaluation");
      expect(await w.status("tenders", d.tenderId)).toBe("Closed");
      expect(JSON.stringify(await Promise.all([a, b, c, d].map(async (x) => (await w.decisions.findByAwardId(x.awardId)).map((y) => y.toJSON()))))).toBe(decisionsBefore);
      expect(JSON.stringify((await w.reports.findAllByTenderId(a.tenderId)).map((r) => r.toJSON()))).toBe(reportsBefore);
      expect(await w.db.collection("contracts").countDocuments()).toBe(0);
      expect(await w.db.collection("awardDecisions").countDocuments()).toBe(4);
      // nothing is left to finish; the returned award is only looked at to see whether a replacement is due (it is not)
      expect(await w.reconciler().run()).toMatchObject({ decisionsCompleted: 0, reconciled: 0, failed: 0 });
    });

    it("is idempotent and lossless under concurrent runs from several workers", async () => {
      const w = await world(uri);
      const items = [await w.crashed("Approved", "nothing-applied"), await w.crashed("Approved", "award-applied"), await w.crashed("Rejected", "nothing-applied")];
      const runs = await Promise.all(Array.from({ length: 6 }, () => w.reconciler().run()));
      expect(runs.every((r) => r.failed === 0)).toBe(true);
      expect(runs.reduce((n, r) => n + r.decisionsCompleted, 0)).toBeGreaterThanOrEqual(3);
      expect(await w.status("awards", items[0]!.awardId)).toBe("Approved");
      expect(await w.status("tenders", items[0]!.tenderId)).toBe("Awarded");
      expect(await w.status("tenders", items[1]!.tenderId)).toBe("Awarded");
      expect(await w.status("awards", items[2]!.awardId)).toBe("Rejected");
      expect(await w.db.collection("awardDecisions").countDocuments()).toBe(3);
      expect((await w.awards.findById(items[0]!.awardId))!.version).toBe(2); // applied exactly once, never twice
    });

    it("fails CLOSED when the tender is missing or no longer Closed: the tender is never touched, the rest of the batch is still processed", async () => {
      const w = await world(uri);
      const missing = await w.crashed("Approved", "nothing-applied");
      const cancelled = await w.crashed("Approved", "nothing-applied");
      const fine = await w.crashed("Rejected", "nothing-applied");
      await w.db.collection("tenders").deleteOne({ _id: missing.tenderId as never });
      await w.db.collection("tenders").updateOne({ _id: cancelled.tenderId as never }, { $set: { status: "Cancelled" } });
      const run = await w.reconciler().run();
      expect(run.unrecoverableInconsistencies).toBe(2);
      expect(run.failures.every((f) => !f.recoverable && f.code === "DECISION_INCONSISTENT")).toBe(true);
      expect(await w.status("tenders", cancelled.tenderId)).toBe("Cancelled"); // never awarded, never revived
      expect(await w.db.collection("tenders").countDocuments({ _id: missing.tenderId as never })).toBe(0);
      expect(await w.status("awards", missing.awardId)).toBe("Approved"); // the award shows its recorded decision; only the tender effect is refused
      expect(await w.status("awards", fine.awardId)).toBe("Rejected"); // the rest of the batch was still processed
    });

    it("fails CLOSED on an approval resting on a superseded report: the tender is not awarded", async () => {
      const w = await world(uri);
      const s = await w.crashed("Approved", "nothing-applied");
      const v1 = (await w.reports.findByTenderId(s.tenderId))!;
      await w.reports.create(EvaluationReport.submit({ reportId: generateId(), tenderId: s.tenderId, submittedBy: "m9", submittedAt: TENDER_NOW, recommendedBidId: v1.recommendedBidId, summary: "newer", ranking: v1.ranking, version: 2, supersedesReportId: v1.reportId, reevaluationId: "re-x" }));
      const run = await w.reconciler().run();
      expect(run.failures).toEqual([{ kind: "decision", awardId: s.awardId, tenderId: s.tenderId, recoverable: false, code: "STALE_REPORT" }]);
      expect(await w.status("awards", s.awardId)).toBe("PendingApproval");
      expect(await w.status("tenders", s.tenderId)).toBe("Closed");
    });

    it("many ordinary pending awards cannot crowd a real interrupted decision out of the batch (the old 200-award window)", async () => {
      const w = await world(uri);
      const filler = Array.from({ length: 650 }, (_, i) => toAwardDocument(Award.create({ awardId: `a-filler-${String(i).padStart(4, "0")}`, tenderId: `t-filler-${i}`, evaluationReportId: `r-filler-${i}`, recommendedBidId: "b", selectedSupplierId: "s", createdBy: "system", now: TENDER_NOW })));
      await w.awards.findByTenderId("warm-up"); // creates the indexes first
      await w.db.collection("awards").insertMany(filler as never[]);
      const real = await w.crashed("Approved", "nothing-applied"); // its id sorts AFTER the fillers
      expect(await w.decisions.findReconciliationCandidates(200)).toEqual([real.awardId]);
      const run = await w.reconciler().run({ limit: 200 });
      expect(run.decisionsCompleted).toBe(1);
      expect(await w.status("tenders", real.tenderId)).toBe("Awarded");
    });

    it("reconcileAll no longer aborts on one bad record", async () => {
      const w = await world(uri);
      const ok = await w.crashed("Rejected", "nothing-applied");
      const bad = await w.crashed("Approved", "nothing-applied");
      await w.db.collection("tenders").deleteOne({ _id: bad.tenderId as never });
      const results = await w.decisions.reconcileAll();
      expect(results.map((r) => r.awardId).sort()).toEqual([bad.awardId, ok.awardId].sort());
      expect(results.find((r) => r.awardId === bad.awardId)).toMatchObject({ consistent: false });
      expect(await w.status("awards", ok.awardId)).toBe("Rejected");
    });

    it("Stage 6F: completes an interrupted reevaluation and prepares ONE replacement award, even when several workers race", async () => {
      const w = await world(uri);
      const s = await buildAwardScenario(w.repos, {});
      const first = await w.prepare.prepare(s.tenderId);
      const before = (await w.awards.findById(first.awardId))!;
      const next = Award.restore(before.toProps()); next.applyDecision("ReturnedForReevaluation", TENDER_NOW);
      const decision = AwardDecision.record({ decisionId: generateId(), awardBefore: before, decision: "ReturnedForReevaluation", decidedBy: "official-1", now: TENDER_NOW, justification: "Another look." });
      await w.decisions.record({ award: next, expectedVersion: before.version, decision, awardTender: false });
      const v1 = (await w.reports.findByTenderId(s.tenderId))!;
      const reevaluation = Reevaluation.open({ reevaluationId: generateId(), tenderId: s.tenderId, round: 2, awardId: first.awardId, decisionId: decision.decisionId, previousReportId: v1.reportId, reason: "Another look.", initiatedBy: "member-1", now: TENDER_NOW });
      await w.reevaluations.create(reevaluation);
      const v2 = await w.reports.create(EvaluationReport.submit({ reportId: generateId(), tenderId: s.tenderId, submittedBy: "member-2", submittedAt: TENDER_NOW, recommendedBidId: v1.recommendedBidId, summary: "again", ranking: v1.ranking, version: 2, supersedesReportId: v1.reportId, reevaluationId: reevaluation.reevaluationId }));
      const runs = await Promise.all(Array.from({ length: 4 }, () => w.reconciler().run()));
      expect(runs.reduce((n, r) => n + r.reevaluationsCompleted, 0)).toBeGreaterThanOrEqual(1);
      expect(runs.map((r) => r.unrecoverableInconsistencies)).toEqual([0, 0, 0, 0]);
      expect(await w.reevaluations.findByAwardId(first.awardId)).toMatchObject({ status: "Completed", replacementReportId: v2.reportId });
      const all = await w.db.collection("awards").find({ tenderId: s.tenderId as never }).toArray();
      expect(all).toHaveLength(2);
      const replacement = all.find((a) => String(a._id) !== first.awardId)!;
      expect(replacement).toMatchObject({ status: "PendingApproval", evaluationReportId: v2.reportId });
      expect(await w.status("awards", first.awardId)).toBe("ReturnedForReevaluation");
      expect(await w.db.collection("awardDecisions").countDocuments()).toBe(1); // no decision created by recovery
      expect(await w.status("tenders", s.tenderId)).toBe("Closed");
      expect(await w.db.collection("contracts").countDocuments()).toBe(0);
    });

    it("the real worker, started against this database, completes an interrupted decision and stops cleanly", async () => {
      const w = await world(uri);
      const s = await w.crashed("Approved", "nothing-applied");
      const lines: string[] = [];
      const log = { logInfo: (m: string) => lines.push(m), logWarning: (m: string) => lines.push(m) };
      const worker = new AwardReconciliationWorker(w.reconciler(), { enabled: true, intervalSeconds: 3600, batchSize: 50 }, log);
      expect(worker.start()).toBe("started");
      for (let i = 0; i < 100 && (await w.status("tenders", s.tenderId)) !== "Awarded"; i += 1) await new Promise((r) => setTimeout(r, 50));
      expect(await w.status("awards", s.awardId)).toBe("Approved");
      expect(await w.status("tenders", s.tenderId)).toBe("Awarded");
      await worker.stop();
      expect(worker.isStarted).toBe(false);
      expect(lines).toContain("Award reconciliation worker stopped.");
    });
  });
}
