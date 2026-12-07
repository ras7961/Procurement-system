import { afterAll, describe, expect, it } from "vitest";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { DeliberationRecord } from "@/entities/DeliberationRecord";
import { EvaluationSetup } from "@/entities/EvaluationSetup";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoCommitteeAssignmentRepository } from "@/repositories/MongoCommitteeAssignmentRepository";
import { MongoDeliberationRecordRepository } from "@/repositories/MongoDeliberationRecordRepository";
import { MongoEvaluationSetupRepository } from "@/repositories/MongoEvaluationSetupRepository";
import { resolveMongoTestTarget } from "../support/mongoTestTarget";

const target = await resolveMongoTestTarget();
console.info(`[integration] Stage 10.3A Mongo tests target: ${target ? target.source : "none (SKIPPED)"}`);
let connection: MongoDBConnection | null = null;
function getConnection(): MongoDBConnection {
  if (!target) throw new Error("no target");
  if (!connection) {
    const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: target.uri, MONGODB_DB_NAME: target.databaseName });
    connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  }
  return connection;
}
afterAll(async () => {
  if (!target) return;
  if (connection) {
    await (await getConnection().getDatabase()).dropDatabase();
    await connection.closeConnection();
  }
  await target.stop();
});

const NOW = new Date("2026-11-01T08:00:00Z");

describe.skipIf(!target)("Stage 10.3A persistence against a real MongoDB", () => {
  it("keeps methodology criteria (and reads an older record without them as none)", async () => {
    const repo = new MongoEvaluationSetupRepository(getConnection());
    const base = { procurementType: "Goods" as const, method: "LowestEvaluatedPrice" as const, minimumTechnicalScore: 60, technicalWeight: null, financialWeight: null, updatedBy: "u", updatedAt: NOW };
    const criteria = [
      { criterionId: "c-1", name: "Approach", description: "d", guidance: "g", maxScore: 10, weight: 70 },
      { criterionId: "c-2", name: "Team", description: "", guidance: "", maxScore: 5, weight: 30 },
    ];
    await repo.save(EvaluationSetup.restore({ ...base, tenderId: "t-1", criteria }));
    expect((await repo.findByTenderId("t-1"))?.criteria).toEqual(criteria);
    const db = await getConnection().getDatabase();
    await db.collection("evaluationSetups").insertOne({ _id: "t-old" as never, ...base });
    expect((await repo.findByTenderId("t-old"))?.criteria).toEqual([]);
  });

  it("stores the evaluation deadline and finds Active assignments due in a window, soonest first", async () => {
    const repo = new MongoCommitteeAssignmentRepository(getConnection());
    const mk = async (tenderId: string, evaluatorId: string, days: number | null) => {
      const a = CommitteeAssignment.assign({ assignmentId: `${tenderId}-${evaluatorId}`, tenderId, evaluatorId, assignedBy: "admin", now: NOW });
      if (days !== null) a.setEvaluationDeadline(new Date(NOW.getTime() + days * 86_400_000), NOW);
      return repo.create(a);
    };
    await mk("t-9", "e1", 5);
    await mk("t-9", "e2", 2);
    await mk("t-9", "e3", 30);
    await mk("t-9", "e4", null);
    const due = await repo.findActiveWithDeadlineBetween(NOW, new Date(NOW.getTime() + 7 * 86_400_000), 10);
    expect(due.map((a) => a.evaluatorId)).toEqual(["e2", "e1"]);
    expect((await repo.findById("t-9-e1"))?.evaluationDeadline?.toISOString()).toBe(new Date(NOW.getTime() + 5 * 86_400_000).toISOString());
    expect((await repo.findById("t-9-e4"))?.evaluationDeadline).toBeNull();
    const e2 = (await repo.findById("t-9-e2"))!;
    e2.remove("admin", NOW);
    await repo.update(e2, { expectedStatus: "Active" });
    expect((await repo.findActiveWithDeadlineBetween(NOW, new Date(NOW.getTime() + 7 * 86_400_000), 10)).map((a) => a.evaluatorId)).toEqual(["e1"]);
  });

  it("appends deliberation records and reads them back oldest first, per tender and round", async () => {
    const repo = new MongoDeliberationRecordRepository(getConnection());
    const rec = (id: string, tenderId: string, round: number, minutes: number) =>
      repo.create(DeliberationRecord.record({ recordId: id, tenderId, round, kind: "Deliberation note", note: `note ${id}`, recordedBy: "m1", now: new Date(NOW.getTime() + minutes * 60_000) }));
    await rec("r2", "t-5", 1, 2);
    await rec("r1", "t-5", 1, 1);
    await rec("r3", "t-5", 2, 3);
    await rec("r4", "t-6", 1, 4);
    const got = await repo.findByTenderId("t-5", 1, 50);
    expect(got.map((r) => r.recordId)).toEqual(["r1", "r2"]);
    expect(got[0]!.toJSON()).toMatchObject({ note: "note r1", bidId: null, criterionId: null, round: 1 });
  });
});
