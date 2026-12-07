import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { AIAnalysis, MAX_FOLLOW_UPS, newFollowUp } from "@/entities/AIAnalysis";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { AI_ANALYSES_COLLECTION, MongoAIAnalysisRepository } from "@/repositories/MongoAIAnalysisRepository";

/** REAL MongoDB tests for Stage 12 follow-ups. Skipped (never reported as passed) unless a MONGODB_TEST_* server is named. */
const URI = process.env.MONGODB_TEST_STANDALONE_URI?.trim() || process.env.MONGODB_TEST_REPLICA_URI?.trim() || null;
console.info(`[integration] AI follow-up repository tests: ${URI ? "AVAILABLE" : "none (SKIPPED)"}`);

let connection: MongoDBConnection | null = null;
afterAll(async () => { if (connection) { await (await connection.getDatabase()).dropDatabase(); await connection.closeConnection(); } });

const now = new Date("2026-03-01T10:00:00Z");
const finding = { kind: "AIObservation" as const, category: "C", statement: "S", severity: "Info" as const, sources: [{ ref: "BID-1.technicalProposal", quote: null }] };
const followUp = (i: number) => newFollowUp({ followUpId: `f${i}`, question: `Question ${i}`, askedBy: "u1", askedAt: now, answer: "A", observations: [finding], modelName: "m", discardedFindings: 0 });
function completed(id: string, status: "Completed" | "Processing" = "Completed") {
  const a = AIAnalysis.start({ analysisId: id, analysisType: "Document Analysis", tenderId: "t1", bidId: "b1", requestedBy: "u1", inputReferences: [{ label: "BID-1", bidId: "b1" }], now });
  if (status === "Completed") a.complete({ summary: "S", findings: [finding], recommendation: null, riskLevel: null, confidenceScore: null, modelName: "m", discardedFindings: 0 });
  return a;
}

describe.skipIf(URI === null)("MongoAIAnalysisRepository.appendFollowUp on a real MongoDB", () => {
  const repo = () => {
    const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: URI!, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
    connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
    return new MongoAIAnalysisRepository(connection);
  };

  it("stores follow-ups in order with real dates, and reads them back", async () => {
    const r = repo();
    await r.create(completed("a1"));
    await r.appendFollowUp("a1", followUp(1), MAX_FOLLOW_UPS);
    const stored = await r.appendFollowUp("a1", followUp(2), MAX_FOLLOW_UPS);
    expect(stored.toProps().followUps.map((f) => f.followUpId)).toEqual(["f1", "f2"]);
    const again = (await r.findById("a1"))!.toProps().followUps[0]!;
    expect(again.askedAt).toBeInstanceOf(Date);
    expect(again.askedAt.toISOString()).toBe(now.toISOString());
    expect(again.observations[0]!.sources[0]!.ref).toBe("BID-1.technicalProposal");
  });

  it("is atomic: 15 simultaneous follow-ups store exactly 10 and the rest are refused", async () => {
    const r = repo();
    await r.create(completed("a2"));
    const results = await Promise.allSettled(Array.from({ length: 15 }, (_, i) => r.appendFollowUp("a2", followUp(i), MAX_FOLLOW_UPS)));
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(10);
    expect((await r.findById("a2"))!.toProps().followUps).toHaveLength(10);
    expect(new Set((await r.findById("a2"))!.toProps().followUps.map((f) => f.followUpId)).size).toBe(10);
  });

  it("refuses a Processing analysis, and an unknown one, and still reads analyses stored before Stage 12 (no followUps field)", async () => {
    const r = repo();
    await r.create(completed("a3", "Processing"));
    await expect(r.appendFollowUp("a3", followUp(1), 10)).rejects.toBeTruthy();
    await expect(r.appendFollowUp("missing", followUp(1), 10)).rejects.toBeTruthy();
    await r.create(completed("a4"));
    await (await connection!.getDatabase()).collection(AI_ANALYSES_COLLECTION).updateOne({ _id: "a4" } as never, { $unset: { followUps: "" } });
    expect((await r.findById("a4"))!.toProps().followUps).toEqual([]);
    expect((await r.appendFollowUp("a4", followUp(1), 10)).toProps().followUps).toHaveLength(1);
  });
});
