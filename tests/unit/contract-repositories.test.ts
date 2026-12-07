import { describe, expect, it } from "vitest";
import { Contract } from "@/entities/Contract";
import { ContractAmendment } from "@/entities/ContractAmendment";
import { ContractMilestone } from "@/entities/ContractMilestone";
import { ContractModifiedException, DatabaseOperationException, DuplicateContractException } from "@/entities/exceptions";
import { SupplierPerformance } from "@/entities/SupplierPerformance";
import type { ContractAmendmentRepositoryInterface, ContractMilestoneRepositoryInterface, ContractRepositoryInterface, SupplierPerformanceRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import { MongoContractAmendmentRepository, MongoContractMilestoneRepository, MongoContractRepository, MongoSupplierPerformanceRepository } from "@/repositories/MongoContractRepositories";
import { catchAsyncError, TENDER_NOW } from "../support/fixtures";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { InMemoryContractAmendmentRepository, InMemoryContractMilestoneRepository, InMemoryContractRepository, InMemorySupplierPerformanceRepository } from "../support/InMemoryContractRepositories";

const at = (days: number) => new Date(TENDER_NOW.getTime() + days * 86_400_000);
const contract = (id: string, tenderId = `t-${id}`, createdDays = 0) =>
  Contract.create({ contractId: id, tenderId, supplierId: "s-1", awardId: `a-${id}`, evaluationReportId: `r-${id}`, bidId: `bid-${id}`, brokerId: "b-1", createdBy: "u", now: at(createdDays), contractTitle: "Supply", contractDescription: "Desks", contractAmount: 1000, startDate: at(1), endDate: at(100), termsAndConditions: "Terms" });
const milestone = (id: string, contractId: string, dueDays: number) => ContractMilestone.create({ milestoneId: id, contractId, milestoneName: "M", description: "D", dueDate: at(dueDays), paymentAmount: 10, createdBy: "u", now: TENDER_NOW });

function suite(name: string, make: () => { contracts: ContractRepositoryInterface; milestones: ContractMilestoneRepositoryInterface; amendments: ContractAmendmentRepositoryInterface; performance: SupplierPerformanceRepositoryInterface }) {
  describe(`contract repositories: ${name}`, () => {
    it("round-trips a contract and refuses a second contract for the same tender", async () => {
      const { contracts } = make();
      const c = contract("c-1", "t-1");
      await contracts.create(c);
      expect((await contracts.findById("c-1"))?.toJSON()).toEqual(c.toJSON());
      expect((await contracts.findByTenderId("t-1"))?.contractId).toBe("c-1");
      expect(await contracts.findById("none")).toBeNull();
      expect(await catchAsyncError(() => contracts.create(contract("c-2", "t-1")))).toBeInstanceOf(DuplicateContractException);
    });

    it("Stage 6D: one contract per award (even for a different tender), findByAwardId, and concurrent creates for one award leave one", async () => {
      const { contracts } = make();
      const first = contract("c-1", "t-1");
      await contracts.create(first);
      const sameAward = Contract.restore({ ...contract("c-2", "t-2").toProps(), awardId: first.awardId });
      expect(await catchAsyncError(() => contracts.create(sameAward))).toBeInstanceOf(DuplicateContractException);
      expect((await contracts.findByAwardId(first.awardId))?.contractId).toBe("c-1");
      expect(await contracts.findByAwardId("none")).toBeNull();
      const race = await Promise.allSettled(["x", "y"].map((n) => contracts.create(Contract.restore({ ...contract(`c-${n}`, `t-${n}`).toProps(), awardId: "a-race" }))));
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("Stage 6D: the origin (award, report, bid, tender, supplier) is persisted and update() never rewrites it", async () => {
      const { contracts } = make();
      const c = contract("c-1", "t-1");
      await contracts.create(c);
      expect((await contracts.findById("c-1"))!.toProps()).toMatchObject({ awardId: "a-c-1", evaluationReportId: "r-c-1", bidId: "bid-c-1", tenderId: "t-1", supplierId: "s-1" });
      const tampered = Contract.restore({ ...c.toProps(), awardId: "a-evil", evaluationReportId: "r-evil", bidId: "bid-evil", tenderId: "t-evil", supplierId: "s-evil", contractTitle: "New title", version: 2 });
      await contracts.update(tampered, { expectedVersion: 1 });
      const stored = (await contracts.findById("c-1"))!.toProps();
      expect(stored).toMatchObject({ contractTitle: "New title", awardId: "a-c-1", evaluationReportId: "r-c-1", bidId: "bid-c-1", tenderId: "t-1", supplierId: "s-1" });
    });

    it("only one of two concurrent creates for a tender succeeds", async () => {
      const { contracts } = make();
      const results = await Promise.allSettled([contracts.create(contract("c-a", "t-x")), contracts.create(contract("c-b", "t-x"))]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("update is conditional on the version that was read: a stale writer changes nothing", async () => {
      const { contracts } = make();
      await contracts.create(contract("c-1"));
      const first = (await contracts.findById("c-1"))!;
      const second = (await contracts.findById("c-1"))!;
      first.transition("activate", "u", at(2));
      await contracts.update(first, { expectedVersion: 1 });
      second.updateDraft({ contractTitle: "Other" }, "u", at(3));
      expect(await catchAsyncError(() => contracts.update(second, { expectedVersion: 1 }))).toBeInstanceOf(ContractModifiedException);
      const stored = (await contracts.findById("c-1"))!;
      expect(stored.status).toBe("Active");
      expect(stored.toJSON().contractTitle).toBe("Supply");
    });

    it("lists newest first and applies broker, supplier, draft and status filters", async () => {
      const { contracts } = make();
      await contracts.create(contract("old", "t1", 0));
      const active = contract("new", "t2", 5);
      active.transition("activate", "u", at(6));
      await contracts.create(active);
      expect((await contracts.findAll()).map((c) => c.contractId)).toEqual(["new", "old"]);
      expect((await contracts.findAll({ excludeDraft: true })).map((c) => c.contractId)).toEqual(["new"]);
      expect((await contracts.findAll({ statuses: ["Draft"] })).map((c) => c.contractId)).toEqual(["old"]);
      expect(await contracts.findAll({ brokerId: "other" })).toEqual([]);
      expect(await contracts.findAll({ supplierId: "s-1", limit: 1, skip: 1 })).toHaveLength(1);
    });

    it("finds overdue milestones: not completed and due before the reference date, earliest first", async () => {
      const { milestones } = make();
      await milestones.create(milestone("m-late", "c", 10));
      await milestones.create(milestone("m-later", "c", 20));
      await milestones.create(milestone("m-future", "c", 90));
      expect((await milestones.findOverdue(at(30))).map((m) => m.milestoneId)).toEqual(["m-late", "m-later"]);
      expect((await milestones.findByContractId("c")).map((m) => m.milestoneId)).toEqual(["m-late", "m-later", "m-future"]);
      const done = (await milestones.findById("m-late"))!;
      done.progress("start", "u", at(11));
      done.progress("submit-deliverable", "u", at(12), { evidenceReferences: ["doc-1"] });
      done.progress("verify", "u", at(13), { notes: "ok" });
      done.progress("approve", "u", at(14));
      await milestones.update(done, { expectedVersion: 1 });
      expect((await milestones.findOverdue(at(30))).map((m) => m.milestoneId)).toEqual(["m-later"]);
      expect(await catchAsyncError(() => milestones.update(done, { expectedVersion: 1 }))).toBeInstanceOf(ContractModifiedException);
    });

    it("keeps amendments in sequence order and refuses a repeated sequence number", async () => {
      const { amendments } = make();
      const record = (id: string, sequence: number) => ContractAmendment.record({ amendmentId: id, contractId: "c", sequence, reason: "Scope", effectiveDate: at(5), changes: [{ field: "contractAmount", previousValue: 1, newValue: 2 }], recordedBy: "u", recordedAt: at(5) });
      await amendments.create(record("a2", 2));
      await amendments.create(record("a1", 1));
      expect((await amendments.findByContractId("c")).map((a) => a.sequence)).toEqual([1, 2]);
      expect(await catchAsyncError(() => amendments.create(record("a3", 2)))).toBeInstanceOf(ContractModifiedException);
    });

    it("stores performance records per contract and supplier and guards updates by version", async () => {
      const { performance } = make();
      const r = SupplierPerformance.create({ performanceId: "p-1", supplierId: "s-1", contractId: "c", evaluatorId: "u", now: at(1), changes: { deliveryScore: 80 } });
      await performance.create(r);
      expect((await performance.findByContractId("c")).map((p) => p.performanceId)).toEqual(["p-1"]);
      expect((await performance.findBySupplierId("s-1"))).toHaveLength(1);
      const loaded = (await performance.findById("p-1"))!;
      loaded.update({ qualityScore: 70 }, "u", at(2));
      await performance.update(loaded, { expectedVersion: 1 });
      expect(await catchAsyncError(() => performance.update(loaded, { expectedVersion: 1 }))).toBeInstanceOf(ContractModifiedException);
    });
  });
}

suite("in-memory", () => ({ contracts: new InMemoryContractRepository(), milestones: new InMemoryContractMilestoneRepository(), amendments: new InMemoryContractAmendmentRepository(), performance: new InMemorySupplierPerformanceRepository() }));
suite("Mongo repositories on a fake collection (not a real MongoDB)", () => {
  const conn = () => fakeConnection(new FakeMongoCollection());
  return { contracts: new MongoContractRepository(conn()), milestones: new MongoContractMilestoneRepository(conn()), amendments: new MongoContractAmendmentRepository(conn()), performance: new MongoSupplierPerformanceRepository(conn()) };
});

describe("Mongo contract repository driver errors", () => {
  it("turns an unexpected driver failure into a safe DatabaseOperationException", async () => {
    const collection = new FakeMongoCollection();
    const repo = new MongoContractRepository(fakeConnection(collection));
    collection.failWith = new Error("secret host detail");
    const error = await catchAsyncError(() => repo.findById("x"));
    expect(error).toBeInstanceOf(DatabaseOperationException);
    expect(error.message).not.toMatch(/secret/);
  });
});
