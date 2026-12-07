import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { ProcurementRequest } from "@/entities/ProcurementRequest";
import { newComplianceReview } from "@/entities/ComplianceReview";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoComplianceReviewRepository } from "@/repositories/MongoComplianceReviewRepository";
import { MongoProcurementRequestRepository } from "@/repositories/MongoProcurementRequestRepository";

/** REAL MongoDB tests (Stage 18 repositories). Run only when MONGODB_TEST_STANDALONE_URI / MONGODB_TEST_REPLICA_URI name a server; SKIPPED otherwise. */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}
const T0 = new Date("2030-01-01T00:00:00Z");
const make = (id: string, broker: string | null = null) => ProcurementRequest.create({ requestId: id, requestedBy: "admin-1", brokerId: broker, now: T0, title: `Request ${id}`, description: "Synthetic description", category: "Works", estimatedBudget: 1000 });

for (const target of TARGETS) {
  const uri = target.uri;
  describe.skipIf(uri === null)(`REAL MongoDB (${target.name}): Stage 18 repositories`, () => {
    it("requests: create, find, filter by broker and status, and conditional update on version", async () => {
      const repo = new MongoProcurementRequestRepository(connect(uri!));
      await repo.create(make("r1", "b1")); await repo.create(make("r2", "b2"));
      expect((await repo.findById("r1"))?.toProps()).toMatchObject({ requestId: "r1", brokerId: "b1", status: "Draft", version: 1 });
      expect(await repo.findById("nope")).toBeNull();
      expect((await repo.findAll({ brokerId: "b2" })).map((r) => r.requestId)).toEqual(["r2"]);
      const r1 = (await repo.findById("r1"))!;
      r1.step("submit", "admin-1", T0);
      await repo.update(r1, { expectedVersion: 1 });
      expect((await repo.findById("r1"))?.status).toBe("Submitted");
      expect((await repo.findAll({ status: "Submitted" })).map((r) => r.requestId)).toEqual(["r1"]);
      const stale = (await repo.findById("r1"))!;
      stale.step("startReview", "b1", T0);
      await expect(repo.update(stale, { expectedVersion: 1 })).rejects.toMatchObject({ code: "REQUEST_MODIFIED" });
      await expect(repo.create(make("r1"))).rejects.toBeDefined();
    });
    it("compliance reviews: one review per row, upsert replaces it, rows are listed per bid", async () => {
      const repo = new MongoComplianceReviewRepository(connect(uri!));
      const base = { bidId: "bid-1", tenderId: "t-1", kind: "requirement", index: 0, text: "Valid licence", note: null, reviewedBy: "m1", now: T0 };
      await repo.upsert(newComplianceReview({ ...base, decision: "Needs clarification" }));
      await repo.upsert(newComplianceReview({ ...base, decision: "Confirmed met", note: "seen" }));
      await repo.upsert(newComplianceReview({ ...base, index: 1, text: "Insurance", decision: "Not met" }));
      await repo.upsert(newComplianceReview({ ...base, bidId: "bid-2", decision: "Not met" }));
      const rows = await repo.findByBid("bid-1");
      expect(rows).toHaveLength(2);
      expect(await repo.find("bid-1", "requirement", 0)).toMatchObject({ decision: "Confirmed met", note: "seen" });
      expect(await repo.find("bid-1", "criterion", 0)).toBeNull();
    });
  });
}
