import { describe, expect, it } from "vitest";
import { AIAnalysis } from "@/entities/AIAnalysis";
import { AIAnalysisNotFoundException, AIAnalysisRepositoryException, DatabaseOperationException } from "@/entities/exceptions";
import type { AIAnalysisRepositoryInterface } from "@/interfaces/repositories/AIAnalysisRepositoryInterface";
import { toAIAnalysis, toAIAnalysisDocument } from "@/repositories/aiAnalysisDocumentMapper";
import { AI_ANALYSIS_TENDER_INDEX, MongoAIAnalysisRepository } from "@/repositories/MongoAIAnalysisRepository";
import { catchAsyncError, TENDER_NOW } from "../support/fixtures";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { InMemoryAIAnalysisRepository } from "../support/InMemoryAIAnalysisRepository";

const make = (id: string, tenderId = "t-1", minutes = 0) =>
  AIAnalysis.start({ analysisId: id, analysisType: "Risk Assessment", tenderId, bidId: "b-1", requestedBy: "u", inputReferences: [{ label: "BID-1", bidId: "b-1" }], now: new Date(TENDER_NOW.getTime() + minutes * 60_000) });
const done = (a: AIAnalysis) => a.complete({ summary: "S", findings: [{ kind: "ExtractedFact", category: "c", statement: "s", severity: "Info", sources: [{ ref: "BID-1.technicalProposal", quote: null }] }], recommendation: null, riskLevel: "Low", confidenceScore: 0.4, modelName: "m", discardedFindings: 2 });

function contract(name: string, create: () => AIAnalysisRepositoryInterface) {
  describe(`AIAnalysisRepositoryInterface: ${name}`, () => {
    it("stores and reads back an analysis exactly, and refuses a duplicate id", async () => {
      const repo = create();
      const a = make("a-1");
      await repo.create(a);
      expect((await repo.findById("a-1"))?.toJSON()).toEqual(a.toJSON());
      expect(await repo.findById("nope")).toBeNull();
      expect(await catchAsyncError(() => repo.create(make("a-1")))).toBeInstanceOf(AIAnalysisRepositoryException);
    });

    it("lists a tender's analyses newest first with paging, and only that tender's", async () => {
      const repo = create();
      await repo.create(make("old", "t-1", 0));
      await repo.create(make("new", "t-1", 10));
      await repo.create(make("other", "t-2", 20));
      expect((await repo.findByTenderId("t-1")).map((a) => a.analysisId)).toEqual(["new", "old"]);
      expect((await repo.findByTenderId("t-1", { limit: 1, skip: 1 })).map((a) => a.analysisId)).toEqual(["old"]);
      expect(await repo.findByTenderId("t-3")).toEqual([]);
    });

    it("updates a Processing analysis once; a finished or missing one cannot be overwritten", async () => {
      const repo = create();
      await repo.create(make("a-1"));
      const a = (await repo.findById("a-1"))!;
      done(a);
      expect((await repo.update(a, { expectedStatus: "Processing" })).toJSON()).toMatchObject({ status: "Completed", discardedFindings: 2 });
      const again = AIAnalysis.restore(a.toProps());
      expect(await catchAsyncError(() => repo.update(again, { expectedStatus: "Processing" }))).toBeInstanceOf(AIAnalysisRepositoryException);
      expect(await catchAsyncError(() => repo.update(make("ghost"), { expectedStatus: "Processing" }))).toBeInstanceOf(AIAnalysisNotFoundException);
    });
  });
}

contract("in memory", () => new InMemoryAIAnalysisRepository());
contract("Mongo (fake collection)", () => new MongoAIAnalysisRepository(fakeConnection(new FakeMongoCollection())));

describe("MongoAIAnalysisRepository", () => {
  it("uses the domain id as _id, round-trips, creates its index once, and turns driver failures into safe errors", async () => {
    const a = make("a-1");
    expect(toAIAnalysisDocument(a)._id).toBe("a-1");
    expect(toAIAnalysis(toAIAnalysisDocument(a)).toJSON()).toEqual(a.toJSON());
    const collection = new FakeMongoCollection();
    const repo = new MongoAIAnalysisRepository(fakeConnection(collection));
    await repo.create(a);
    await repo.findById("a-1");
    expect(collection.indexes.map((i) => i.name)).toEqual([AI_ANALYSIS_TENDER_INDEX]);
    collection.failWith = new Error("mongodb://user:pw@host connection lost");
    const error = await catchAsyncError(() => repo.findById("a-1"));
    expect(error).toBeInstanceOf(DatabaseOperationException);
    expect(error.message).not.toContain("pw");
  });
});
