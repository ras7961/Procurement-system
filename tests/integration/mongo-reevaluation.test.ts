import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Award } from "@/entities/Award";
import { AwardDecision } from "@/entities/AwardDecision";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoAwardDecisionRepository } from "@/repositories/MongoAwardDecisionRepository";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { MongoBidRepository } from "@/repositories/MongoBidRepository";
import { MongoEvaluationReportRepository } from "@/repositories/MongoEvaluationReportRepository";
import { MongoEvaluationRepository } from "@/repositories/MongoEvaluationRepository";
import { MongoReevaluationRepository } from "@/repositories/MongoReevaluationRepository";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { MongoSupplierRepository } from "@/repositories/MongoSupplierRepository";
import { MongoTenderRepository } from "@/repositories/MongoTenderRepository";
import { MongoUserRepository } from "@/repositories/MongoUserRepository";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { PrepareAwardUseCase } from "@/usecases/award/PrepareAwardUseCase";
import { buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { TENDER_NOW } from "../support/fixtures";
import { runReevaluationContract } from "../support/reevaluationRepositoryContract";

/**
 * REAL MongoDB tests for Stage 6F: report versions, evaluation rounds, reevaluations (indexes, uniqueness under concurrency, idempotent
 * completion), the legacy evaluation-index migration and the award restart. Run only against servers named by
 *   MONGODB_TEST_REPLICA_URI (replica set)   MONGODB_TEST_STANDALONE_URI (standalone)
 * and SKIPPED otherwise (never reported as passed). Throw-away databases with random names are created and dropped.
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Reevaluation tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}
let counter = 0;

for (const target of TARGETS) {
  describe.skipIf(!target.uri)(`Stage 6F against a real MongoDB (${target.name})`, () => {
    const uri = target.uri ?? "";
    runReevaluationContract(`real ${target.name}`, () => {
      const connection = connect(uri);
      const suffix = (counter += 1);
      return {
        reports: new MongoEvaluationReportRepository(connection, { collectionName: `reports_${suffix}` }),
        reevaluations: new MongoReevaluationRepository(connection, { collectionName: `reevaluations_${suffix}` }),
        evaluations: new MongoEvaluationRepository(connection, { collectionName: `evaluations_${suffix}` }),
      };
    });

    it("creates the Stage 6F indexes and drops the pre-6F evaluation index (a one-time, idempotent migration)", async () => {
      const connection = connect(uri);
      const db = await connection.getDatabase();
      await db.collection("legacy_evals").createIndex({ bidId: 1, evaluatorId: 1 }, { unique: true, name: "bidId_evaluatorId_unique" });
      const evaluations = new MongoEvaluationRepository(connection, { collectionName: "legacy_evals" });
      await evaluations.ensureIndexes();
      await evaluations.ensureIndexes(); // repeating is harmless
      const names = (await db.collection("legacy_evals").indexes()).map((i) => i.name);
      expect(names).toContain("bidId_evaluatorId_round_unique");
      expect(names).not.toContain("bidId_evaluatorId_unique");

      const reports = new MongoEvaluationReportRepository(connection, { collectionName: "r6f" });
      const reevaluations = new MongoReevaluationRepository(connection, { collectionName: "re6f" });
      await reports.findByTenderId("x");
      await reevaluations.findOpenByTenderId("x");
      const reportIndexes = (await db.collection("r6f").indexes()).map((i) => i.name);
      expect(reportIndexes).toEqual(expect.arrayContaining(["tenderId_version_unique", "supersedesReportId_unique"]));
      const reIndexes = (await db.collection("re6f").indexes()).map((i) => i.name);
      expect(reIndexes).toEqual(expect.arrayContaining(["awardId_unique", "tenderId_round_unique", "tenderId_open_unique"]));
    });

    it("restarts the award workflow: a returned award on an older report allows ONE new pending award for the replacement report; the original stays", async () => {
      const connection = connect(uri);
      const users = new MongoUserRepository(connection);
      const roles = new MongoRoleRepository(connection);
      await new SeedRolesUseCase(roles).execute();
      const tenders = new MongoTenderRepository(connection);
      const bids = new MongoBidRepository(connection);
      const suppliers = new MongoSupplierRepository(connection);
      const reports = new MongoEvaluationReportRepository(connection);
      const awards = new MongoAwardRepository(connection);
      const decisions = new MongoAwardDecisionRepository(connection);
      const s = await buildAwardScenario({ users, roles, tenders, bids, suppliers, reports } as ScenarioRepos);
      const prepare = new PrepareAwardUseCase({ users, tenders, reports, bids, suppliers }, awards, undefined, () => TENDER_NOW);

      const first = await prepare.prepare(s.tenderId);
      expect((await prepare.prepare(s.tenderId)).awardId).toBe(first.awardId); // idempotent while the award is for the current report
      const stored = (await awards.findById(first.awardId))!;
      const before = Award.restore(stored.toProps());
      const next = Award.restore(stored.toProps());
      next.applyDecision("ReturnedForReevaluation", TENDER_NOW);
      await decisions.record({ award: next, expectedVersion: before.version, decision: AwardDecision.record({ decisionId: "d-1", awardBefore: before, decision: "ReturnedForReevaluation", decidedBy: "official", now: TENDER_NOW, justification: "again" }), awardTender: false });
      expect((await prepare.prepare(s.tenderId)).awardId).toBe(first.awardId); // still the same report: nothing new

      // replacement report v2 (same recommendation fixture, superseding v1)
      const v1 = (await reports.findByTenderId(s.tenderId))!;
      const { EvaluationReport } = await import("@/entities/EvaluationReport");
      await reports.create(EvaluationReport.submit({ reportId: "rep-v2", tenderId: s.tenderId, submittedBy: "member-9", submittedAt: TENDER_NOW, recommendedBidId: v1.recommendedBidId, summary: "again", ranking: v1.ranking, version: 2, supersedesReportId: v1.reportId, reevaluationId: "re-1" }));
      const results = await Promise.all([prepare.prepare(s.tenderId), prepare.prepare(s.tenderId), prepare.prepare(s.tenderId)]);
      expect(new Set(results.map((r) => r.awardId)).size).toBe(1); // concurrent preparation settles to one
      expect(results[0]!.awardId).not.toBe(first.awardId);
      expect(results[0]).toMatchObject({ status: "PendingApproval", evaluationReportId: "rep-v2" });
      expect((await awards.findByTenderId(s.tenderId))!.awardId).toBe(results[0]!.awardId);
      expect((await awards.findById(first.awardId))!.status).toBe("ReturnedForReevaluation");
      expect(await decisions.findByAwardId(first.awardId)).toHaveLength(1);
    });
  });
}
