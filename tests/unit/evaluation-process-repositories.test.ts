import { describe, expect, it } from "vitest";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { EvaluationReport } from "@/entities/EvaluationReport";
import { EvaluationSetup } from "@/entities/EvaluationSetup";
import { Evaluation } from "@/entities/Evaluation";
import { CommitteeAssignmentNotFoundException, DuplicateCommitteeAssignmentException, DuplicateEvaluationException, EvaluationPreconditionException, InvalidCommitteeAssignmentException } from "@/entities/exceptions";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { EvaluationRepositoryInterface } from "@/interfaces/repositories/EvaluationRepositoryInterface";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";
import { MongoCommitteeAssignmentRepository } from "@/repositories/MongoCommitteeAssignmentRepository";
import { MongoEvaluationReportRepository } from "@/repositories/MongoEvaluationReportRepository";
import { MongoEvaluationRepository } from "@/repositories/MongoEvaluationRepository";
import { MongoEvaluationSetupRepository } from "@/repositories/MongoEvaluationSetupRepository";
import { catchAsyncError, makeBid, TENDER_NOW } from "../support/fixtures";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { InMemoryCommitteeAssignmentRepository } from "../support/InMemoryCommitteeAssignmentRepository";
import { InMemoryEvaluationReportRepository } from "../support/InMemoryEvaluationReportRepository";
import { InMemoryEvaluationRepository } from "../support/InMemoryEvaluationRepository";
import { InMemoryEvaluationSetupRepository } from "../support/InMemoryEvaluationSetupRepository";

const assignment = (id: string, evaluatorId = "u-1", tenderId = "t-1") => CommitteeAssignment.assign({ assignmentId: id, tenderId, evaluatorId, assignedBy: "admin", now: TENDER_NOW });

function assignmentContract(name: string, make: () => CommitteeAssignmentRepositoryInterface) {
  describe(`CommitteeAssignmentRepositoryInterface: ${name}`, () => {
    it("stores records, refuses a second record for the same tender and evaluator (even concurrently), and lists history oldest first", async () => {
      const repo = make();
      await repo.create(assignment("a-1", "u-1"));
      await repo.create(assignment("a-2", "u-2"));
      expect(await catchAsyncError(() => repo.create(assignment("a-3", "u-1")))).toBeInstanceOf(DuplicateCommitteeAssignmentException);
      const race = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => repo.create(assignment(`r-${i}`, "u-race"))));
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await repo.findByTenderId("t-1")).map((a) => a.evaluatorId).sort()).toEqual(["u-1", "u-2", "u-race"]);
      expect(await repo.findByTenderAndEvaluator("t-1", "nobody")).toBeNull();
      expect((await repo.findByTenderAndEvaluator("t-1", "u-1"))?.assignmentId).toBe("a-1");
    });

    it("removal keeps the record; the same member cannot be assigned again", async () => {
      const repo = make();
      const a = await repo.create(assignment("a-1"));
      a.remove("admin-2", TENDER_NOW);
      await repo.update(a, { expectedStatus: "Active" });
      const stored = await repo.findByTenderAndEvaluator("t-1", "u-1");
      expect(stored?.toJSON()).toMatchObject({ status: "Removed", removedBy: "admin-2" });
      expect(await catchAsyncError(() => repo.create(assignment("a-2")))).toBeInstanceOf(DuplicateCommitteeAssignmentException);
    });

    it("a declaration is written once: a stale second write is refused and the first stands", async () => {
      const repo = make();
      await repo.create(assignment("a-1"));
      const first = (await repo.findByTenderAndEvaluator("t-1", "u-1"))!;
      const second = (await repo.findByTenderAndEvaluator("t-1", "u-1"))!;
      first.declare(true, "conflict", TENDER_NOW);
      second.declare(false, "", TENDER_NOW);
      await repo.update(first, { expectedStatus: "Active", expectedDeclared: false });
      expect(await catchAsyncError(() => repo.update(second, { expectedStatus: "Active", expectedDeclared: false }))).toBeInstanceOf(InvalidCommitteeAssignmentException);
      expect((await repo.findByTenderAndEvaluator("t-1", "u-1"))?.isCounted).toBe(false);
      expect(await catchAsyncError(() => repo.update(assignment("ghost")))).toBeInstanceOf(CommitteeAssignmentNotFoundException);
    });
  });
}

function setupContract(name: string, make: () => EvaluationSetupRepositoryInterface) {
  describe(`EvaluationSetupRepositoryInterface: ${name}`, () => {
    it("saves one methodology per tender and replaces it on save", async () => {
      const repo = make();
      const goods = EvaluationSetup.restore({ tenderId: "t-1", procurementType: "Goods", method: "LowestEvaluatedPrice", minimumTechnicalScore: 60, technicalWeight: null, financialWeight: null, updatedBy: "u", updatedAt: TENDER_NOW });
      expect(await repo.findByTenderId("t-1")).toBeNull();
      await repo.save(goods);
      expect((await repo.findByTenderId("t-1"))?.toJSON()).toEqual(goods.toJSON());
      const works = EvaluationSetup.restore({ ...goods.toJSON(), updatedAt: new Date(TENDER_NOW.getTime() + 1000), procurementType: "Works", minimumTechnicalScore: 70 });
      await repo.save(works);
      expect((await repo.findByTenderId("t-1"))?.minimumTechnicalScore).toBe(70);
      expect(await repo.findByTenderId("t-2")).toBeNull();
    });
    it("Stage 10.3A: keeps the criteria with the methodology, and a methodology saved without criteria reads back with none", async () => {
      const repo = make();
      const base = { tenderId: "t-9", procurementType: "Goods" as const, method: "LowestEvaluatedPrice" as const, minimumTechnicalScore: 60, technicalWeight: null, financialWeight: null, updatedBy: "u", updatedAt: TENDER_NOW };
      const criteria = [
        { criterionId: "c-1", name: "Approach", description: "d", guidance: "g", maxScore: 10, weight: 70 },
        { criterionId: "c-2", name: "Team", description: "", guidance: "", maxScore: 5, weight: 30 },
      ];
      await repo.save(EvaluationSetup.restore({ ...base, criteria }));
      expect((await repo.findByTenderId("t-9"))?.criteria).toEqual(criteria);
      await repo.save(EvaluationSetup.restore({ ...base, tenderId: "t-10" }));
      expect((await repo.findByTenderId("t-10"))?.criteria).toEqual([]);
    });
  });
}

function reportContract(name: string, make: () => EvaluationReportRepositoryInterface) {
  describe(`EvaluationReportRepositoryInterface: ${name}`, () => {
    const report = (id: string) => EvaluationReport.submit({ reportId: id, tenderId: "t-1", submittedBy: "u", submittedAt: TENDER_NOW, recommendedBidId: "b-1", summary: "Recommended.", ranking: [] });
    it("stores one report per tender, even under concurrent submissions", async () => {
      const repo = make();
      const results = await Promise.allSettled([repo.create(report("r-1")), repo.create(report("r-2")), repo.create(report("r-3"))]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(EvaluationPreconditionException);
      expect((await repo.findByTenderId("t-1"))?.toJSON()).toMatchObject({ summary: "Recommended.", status: "Submitted" });
      expect(await repo.findByTenderId("t-2")).toBeNull();
    });
  });
}

function evaluationUniqueness(name: string, make: () => EvaluationRepositoryInterface) {
  describe(`EvaluationRepositoryInterface one evaluation per member per bid: ${name}`, () => {
    it("refuses a second evaluation of the same bid by the same member, even concurrently", async () => {
      const repo = make();
      const bid = makeBid({ bidId: "b-1" });
      const make1 = (id: string, evaluatorId: string) => Evaluation.create({ evaluationId: id, bid, evaluatorId, methodology: "LowestEvaluatedPrice", now: TENDER_NOW });
      await repo.create(make1("e-1", "m-1"));
      await repo.create(make1("e-2", "m-2"));
      expect(await catchAsyncError(() => repo.create(make1("e-3", "m-1")))).toBeInstanceOf(DuplicateEvaluationException);
      const race = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => repo.create(make1(`x-${i}`, "m-race"))));
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });
  });
}

const fake = () => fakeConnection(new FakeMongoCollection());
assignmentContract("in memory", () => new InMemoryCommitteeAssignmentRepository());
assignmentContract("Mongo (fake collection)", () => new MongoCommitteeAssignmentRepository(fake()));
setupContract("in memory", () => new InMemoryEvaluationSetupRepository());
setupContract("Mongo (fake collection)", () => new MongoEvaluationSetupRepository(fake()));
reportContract("in memory", () => new InMemoryEvaluationReportRepository());
reportContract("Mongo (fake collection)", () => new MongoEvaluationReportRepository(fake()));
evaluationUniqueness("in memory", () => new InMemoryEvaluationRepository());
evaluationUniqueness("Mongo (fake collection)", () => new MongoEvaluationRepository(fake()));
