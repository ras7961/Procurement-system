import { describe, expect, it } from "vitest";
import { Evaluation } from "@/entities/Evaluation";
import { EvaluationReport } from "@/entities/EvaluationReport";
import { Reevaluation } from "@/entities/Reevaluation";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { EvaluationRepositoryInterface } from "@/interfaces/repositories/EvaluationRepositoryInterface";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";
import { catchAsyncError, makeBid, TENDER_NOW } from "./fixtures";

/** Stage 6F persistence rules, run against every implementation (in-memory, Mongo over a fake collection, real MongoDB). */
let n = 0;
const ranking = [{ bidId: "b1", supplierId: "s1", evaluatedPrice: 1, fullyEvaluated: true, evaluationsCompleted: 3, meanTechnicalScore: 80, meanFinancialScore: null, meanTotalScore: null, compliant: true, qualified: true, rank: 1, tied: false }];
export function makeReport(tenderId: string, version: number, supersedes: string | null = null, reevaluationId: string | null = null) {
  n += 1;
  return EvaluationReport.submit({ reportId: `rep-${tenderId}-${version}-${n}`, tenderId, submittedBy: "m1", submittedAt: TENDER_NOW, recommendedBidId: "b1", summary: "s", ranking, version, supersedesReportId: supersedes, reevaluationId });
}
export function makeReevaluation(tenderId: string, round: number, awardId: string, previousReportId: string) {
  n += 1;
  return Reevaluation.open({ reevaluationId: `re-${n}`, tenderId, round, awardId, decisionId: `d-${awardId}`, previousReportId, reason: "again", initiatedBy: "m1", now: TENDER_NOW });
}

export function runReevaluationContract(name: string, make: () => { reports: EvaluationReportRepositoryInterface; reevaluations: ReevaluationRepositoryInterface; evaluations: EvaluationRepositoryInterface }) {
  describe(`${name}: report versions`, () => {
    it("keeps every version; findByTenderId is the highest; the first version is unchanged", async () => {
      const { reports } = make();
      const v1 = await reports.create(makeReport("t1", 1));
      const v2 = await reports.create(makeReport("t1", 2, v1.reportId, "re-x"));
      expect((await reports.findByTenderId("t1"))!.reportId).toBe(v2.reportId);
      expect((await reports.findByTenderIdAndVersion("t1", 1))!.toJSON()).toEqual(v1.toJSON());
      expect((await reports.findAllByTenderId("t1")).map((r) => r.version)).toEqual([1, 2]);
      expect(await reports.findByTenderIdAndVersion("t1", 3)).toBeNull();
      expect(await reports.findByTenderId("other")).toBeNull();
    });
    it("refuses a second report of the same version and a second replacement of the same report, whatever the race", async () => {
      const { reports } = make();
      const v1 = await reports.create(makeReport("t1", 1));
      const dup = await catchAsyncError(() => reports.create(makeReport("t1", 1)));
      expect(dup.name).toMatch(/Evaluation/);
      const results = await Promise.allSettled([reports.create(makeReport("t1", 2, v1.reportId, "re-a")), reports.create(makeReport("t1", 2, v1.reportId, "re-b"))]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await reports.findAllByTenderId("t1")).toHaveLength(2);
    });
  });

  describe(`${name}: evaluation rounds`, () => {
    it("allows one evaluation per (bid, evaluator, round): round 2 does not collide with round 1", async () => {
      const { evaluations } = make();
      const bid = makeBid({ tenderId: "t1", bidId: "rb1" });
      const mk = (id: string, round: number) => Evaluation.create({ evaluationId: id, bid, evaluatorId: "e1", methodology: "LowestEvaluatedPrice", now: TENDER_NOW, round });
      await evaluations.create(mk("ev1", 1));
      await evaluations.create(mk("ev2", 2));
      expect((await catchAsyncError(() => evaluations.create(mk("ev3", 2)))).name).toMatch(/Duplicate/);
      expect((await evaluations.findByTenderId("t1", { limit: 10, skip: 0 })).map((e) => e.round).sort()).toEqual([1, 2]);
    });
  });

  describe(`${name}: reevaluations`, () => {
    it("stores, finds, and completes once (idempotent for the same report, refuses another)", async () => {
      const { reevaluations } = make();
      const r = await reevaluations.create(makeReevaluation("t1", 2, "a1", "rep1"));
      expect((await reevaluations.findByAwardId("a1"))!.toJSON()).toEqual(r.toJSON());
      expect((await reevaluations.findOpenByTenderId("t1"))!.reevaluationId).toBe(r.reevaluationId);
      expect(await reevaluations.findByAwardId("zzz")).toBeNull();
      r.complete("rep2", TENDER_NOW);
      await reevaluations.complete(r);
      await reevaluations.complete(r); // repeating is harmless
      expect(await reevaluations.findOpenByTenderId("t1")).toBeNull();
      const stored = (await reevaluations.findByAwardId("a1"))!;
      expect(stored).toMatchObject({ status: "Completed", replacementReportId: "rep2" });
      const other = Reevaluation.restore({ ...stored.toProps(), replacementReportId: "rep9" });
      expect((await catchAsyncError(() => reevaluations.complete(other))).name).toMatch(/Reevaluation/);
      expect((await reevaluations.findByAwardId("a1"))!.replacementReportId).toBe("rep2");
    });
    it("allows one reevaluation per award, one per (tender, round) and one OPEN per tender, under concurrency", async () => {
      const { reevaluations } = make();
      const same = await Promise.allSettled([reevaluations.create(makeReevaluation("t1", 2, "a1", "p")), reevaluations.create(makeReevaluation("t1", 2, "a1", "p"))]);
      expect(same.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await catchAsyncError(() => reevaluations.create(makeReevaluation("t1", 3, "a2", "p2")))).name).toMatch(/Duplicate/); // second OPEN for the tender
      expect((await catchAsyncError(() => reevaluations.create(makeReevaluation("t1", 2, "a3", "p3")))).name).toMatch(/Duplicate/); // same round
      expect(await reevaluations.findByTenderId("t1")).toHaveLength(1);
      await reevaluations.create(makeReevaluation("t2", 2, "b1", "p")); // other tenders are independent
      expect(await reevaluations.findOpenByTenderId("t2")).not.toBeNull();
    });
  });
}
