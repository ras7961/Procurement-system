import { describe, expect, it } from "vitest";
import { Reevaluation } from "@/entities/Reevaluation";
import { MongoEvaluationReportRepository } from "@/repositories/MongoEvaluationReportRepository";
import { MongoEvaluationRepository } from "@/repositories/MongoEvaluationRepository";
import { MongoReevaluationRepository } from "@/repositories/MongoReevaluationRepository";
import { TENDER_NOW } from "../support/fixtures";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { InMemoryEvaluationReportRepository } from "../support/InMemoryEvaluationReportRepository";
import { InMemoryEvaluationRepository } from "../support/InMemoryEvaluationRepository";
import { InMemoryReevaluationRepository } from "../support/InMemoryReevaluationRepository";
import { makeReevaluation, makeReport, runReevaluationContract } from "../support/reevaluationRepositoryContract";

runReevaluationContract("in-memory", () => ({ reports: new InMemoryEvaluationReportRepository(), reevaluations: new InMemoryReevaluationRepository(), evaluations: new InMemoryEvaluationRepository() }));
runReevaluationContract("Mongo repositories (fake collection)", () => ({
  reports: new MongoEvaluationReportRepository(fakeConnection(new FakeMongoCollection())),
  reevaluations: new MongoReevaluationRepository(fakeConnection(new FakeMongoCollection())),
  evaluations: new MongoEvaluationRepository(fakeConnection(new FakeMongoCollection())),
}));

describe("Reevaluation entity", () => {
  const open = () => makeReevaluation("t1", 2, "a1", "rep1");
  it("opens at round 2 or later, completes once, and never with its own previous report", () => {
    expect(open().toJSON()).toMatchObject({ status: "Open", replacementReportId: null, completedAt: null });
    expect(() => makeReevaluation("t1", 1, "a1", "rep1")).toThrow();
    const r = open();
    expect(() => r.complete("rep1", TENDER_NOW)).toThrow();
    r.complete("rep2", TENDER_NOW);
    expect(r.status).toBe("Completed");
    expect(() => r.complete("rep3", TENDER_NOW)).toThrow();
    expect(Reevaluation.restore(r.toProps()).toJSON()).toEqual(r.toJSON());
  });
  it("requires a reason and an initiator", () => {
    expect(() => Reevaluation.open({ reevaluationId: "x", tenderId: "t", round: 2, awardId: "a", decisionId: "d", previousReportId: "p", reason: " ", initiatedBy: "m", now: TENDER_NOW })).toThrow();
    expect(() => Reevaluation.open({ reevaluationId: "x", tenderId: "t", round: 2, awardId: "a", decisionId: "d", previousReportId: "p", reason: "r", initiatedBy: "", now: TENDER_NOW })).toThrow();
  });
});

describe("EvaluationReport versions", () => {
  it("version 1 has no predecessor; later versions name the superseded report and the reevaluation", () => {
    expect(makeReport("t", 1).toJSON()).toMatchObject({ version: 1, supersedesReportId: null, reevaluationId: null });
    expect(makeReport("t", 2, "prev", "re").toJSON()).toMatchObject({ version: 2, supersedesReportId: "prev", reevaluationId: "re" });
    expect(() => makeReport("t", 1, "prev")).toThrow();
    expect(() => makeReport("t", 2)).toThrow();
    expect(() => makeReport("t", 0)).toThrow();
  });
  it("reads a report written BEFORE Stage 6F (tenderId as _id, no version fields) as version 1, and a v2 supersedes it", async () => {
    const collection = new FakeMongoCollection();
    const repo = new MongoEvaluationReportRepository(fakeConnection(collection));
    const v1 = makeReport("legacy", 1).toJSON();
    const { tenderId, version, supersedesReportId, reevaluationId, ...rest } = v1 as Record<string, unknown>;
    void tenderId; void version; void supersedesReportId; void reevaluationId;
    await collection.insertOne({ _id: "legacy", ...rest, submittedAt: new Date(String(rest.submittedAt)) });
    const read = (await repo.findByTenderId("legacy"))!;
    expect(read.toJSON()).toMatchObject({ version: 1, supersedesReportId: null, tenderId: "legacy" });
    const v2 = await repo.create(makeReport("legacy", 2, read.reportId, "re-1"));
    expect((await repo.findByTenderId("legacy"))!.reportId).toBe(v2.reportId);
    expect((await repo.findAllByTenderId("legacy")).map((r) => r.version)).toEqual([1, 2]);
  });
});
