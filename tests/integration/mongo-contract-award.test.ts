import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Contract } from "@/entities/Contract";
import { DuplicateContractException } from "@/entities/exceptions";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoContractRepository } from "@/repositories/MongoContractRepositories";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { CreateContractFromAwardUseCase } from "@/usecases/contract/CreateContractFromAwardUseCase";
import { addUser, buildAwardScenario } from "../support/awardScenario";
import { catchAsyncError, TENDER_NOW } from "../support/fixtures";
import { prepareAndDecide } from "../support/approvedAward";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

/**
 * REAL MongoDB tests for Stage 6D contract persistence: the unique indexes (tenderId, awardId, contractReference), real duplicate-key
 * translation, persistence of the award origin, and concurrent creation through the real use case. They run only against servers named
 * by environment variables and are SKIPPED otherwise (never reported as passed):
 *   MONGODB_TEST_REPLICA_URI     a replica set    MONGODB_TEST_STANDALONE_URI  a standalone mongod
 * Contract creation is a single-document insert, so it needs no transaction and must behave the same on both. Only throw-away
 * databases with random names are created and dropped. The tender, bid, supplier and award records the use case reads are the
 * in-memory ones; the contract repository is the REAL Mongo repository.
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Contract-from-award tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
afterAll(async () => {
  for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); }
});
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}
const D = (days: number) => new Date(TENDER_NOW.getTime() + days * 86_400_000);
const terms = { contractTitle: "Office furniture supply", contractDescription: "Desks and chairs", contractAmount: 100000, startDate: D(1), endDate: D(120), termsAndConditions: "Standard terms apply." };
const raw = (id: string, tenderId = `t-${id}`, awardId = `a-${id}`) =>
  Contract.create({ contractId: id, tenderId, supplierId: "s-1", awardId, evaluationReportId: `r-${id}`, bidId: `bid-${id}`, brokerId: "b-1", createdBy: "u", now: D(0), ...terms });

for (const target of TARGETS) {
  describe.skipIf(!target.uri)(`REAL MongoDB (${target.name}): contracts created from approved awards`, () => {
    it("creates the three unique indexes and persists the award origin", async () => {
      const connection = connect(target.uri!);
      const repo = new MongoContractRepository(connection);
      await repo.create(raw("c-1"));
      const indexes = await (await connection.getDatabase()).collection("contracts").indexes();
      const unique = Object.fromEntries(indexes.filter((i) => i.unique).map((i) => [i.name, i.key]));
      expect(unique).toMatchObject({ tenderId_unique: { tenderId: 1 }, awardId_unique: { awardId: 1 }, contractReference_unique: { contractReference: 1 } });
      const stored = await (await connection.getDatabase()).collection("contracts").findOne({ _id: "c-1" as never });
      expect(stored).toMatchObject({ awardId: "a-c-1", evaluationReportId: "r-c-1", bidId: "bid-c-1", tenderId: "t-c-1", supplierId: "s-1" });
      expect((await repo.findByAwardId("a-c-1"))?.contractId).toBe("c-1");
    });

    it("translates real duplicate-key errors for the same tender and for the same award", async () => {
      const repo = new MongoContractRepository(connect(target.uri!));
      await repo.create(raw("c-1", "t-1", "a-1"));
      expect(await catchAsyncError(() => repo.create(raw("c-2", "t-1", "a-2")))).toBeInstanceOf(DuplicateContractException);
      expect(await catchAsyncError(() => repo.create(raw("c-3", "t-3", "a-1")))).toBeInstanceOf(DuplicateContractException);
      expect(await repo.findById("c-2")).toBeNull();
      expect(await repo.findById("c-3")).toBeNull();
    });

    it("update() keeps the stored origin even if the contract object carries a different one", async () => {
      const connection = connect(target.uri!);
      const repo = new MongoContractRepository(connection);
      const c = raw("c-1");
      await repo.create(c);
      await repo.update(Contract.restore({ ...c.toProps(), awardId: "a-evil", bidId: "bid-evil", supplierId: "s-evil", tenderId: "t-evil", contractTitle: "Changed", version: 2 }), { expectedVersion: 1 });
      expect((await (await connection.getDatabase()).collection("contracts").findOne({ _id: "c-1" as never }))).toMatchObject({ contractTitle: "Changed", awardId: "a-c-1", bidId: "bid-c-1", supplierId: "s-1", tenderId: "t-c-1" });
    });

    it("concurrent creation through the real use case: 10 simultaneous identical requests leave exactly ONE contract; a retry adds none", async () => {
      const world = await createInMemoryEvaluationApiWorld();
      try {
        const connection = connect(target.uri!);
        const contracts = new MongoContractRepository(connection);
        const s = await buildAwardScenario(world);
        const award = await prepareAndDecide(world, s.tenderId, "Approved", D(1));
        const uc = new CreateContractFromAwardUseCase(new AuthorizeUseCase(world.users, world.roles), contracts, world.awards, world.awardDecisions, world.tenders, world.reports, world.bids, world.suppliers, world.users, () => D(2));
        const input = { actingUserId: s.broker.userId, awardId: award.awardId, ...terms };
        const results = await Promise.allSettled(Array.from({ length: 10 }, () => uc.execute(input)));
        expect(results.every((r) => r.status === "fulfilled")).toBe(true); // same caller + same terms: the losers get the winner's contract
        const ids = new Set(results.map((r) => (r as PromiseFulfilledResult<{ contract: { contractId: string } }>).value.contract.contractId));
        expect(ids.size).toBe(1);
        expect(results.filter((r) => (r as PromiseFulfilledResult<{ created: boolean }>).value.created)).toHaveLength(1);
        expect(await (await connection.getDatabase()).collection("contracts").countDocuments({})).toBe(1);
        expect((await uc.execute(input)).created).toBe(false);
        expect(await (await connection.getDatabase()).collection("contracts").countDocuments({})).toBe(1);

        // Two DIFFERENT callers racing for one award: exactly one wins, the other is a DuplicateContract.
        const t = await buildAwardScenario(world);
        const award2 = await prepareAndDecide(world, t.tenderId, "Approved", D(1));
        const admin = await addUser(world, "Administrator");
        const race = await Promise.allSettled([uc.execute({ ...input, actingUserId: t.broker.userId, awardId: award2.awardId }), uc.execute({ ...input, actingUserId: admin.userId, awardId: award2.awardId })]);
        expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(((race.find((r) => r.status === "rejected")) as PromiseRejectedResult).reason).toBeInstanceOf(DuplicateContractException);
        expect(await (await connection.getDatabase()).collection("contracts").countDocuments({})).toBe(2);
      } finally { world.dispose(); }
    });
  });
}
