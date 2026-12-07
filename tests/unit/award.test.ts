import { describe, expect, it } from "vitest";
import { Award } from "@/entities/Award";
import {
  AwardPreconditionException, AwardRepositoryException, DatabaseOperationException, DuplicateAwardException, InvalidAwardDataException, InvalidTenderStatusException,
  TenderNotFoundException, UnauthorizedAccessException,
} from "@/entities/exceptions";
import type { AwardCreationPolicyInterface } from "@/interfaces/services/AwardCreationPolicyInterface";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { toAward } from "@/repositories/awardDocumentMapper";
import { ClosedAwardCreationPolicy } from "@/services/ClosedAwardCreationPolicy";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { CreateAwardUseCase } from "@/usecases/award/CreateAwardUseCase";
import { addUser, buildAwardScenario, type ScenarioOptions } from "../support/awardScenario";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { catchAsyncError, catchError, TENDER_NOW } from "../support/fixtures";
import { InMemoryAwardRepository } from "../support/InMemoryAwardRepository";
import { InMemoryBidRepository } from "../support/InMemoryBidRepository";
import { InMemoryEvaluationReportRepository } from "../support/InMemoryEvaluationReportRepository";
import { InMemoryRoleRepository } from "../support/InMemoryRoleRepository";
import { InMemorySupplierRepository } from "../support/InMemorySupplierRepository";
import { InMemoryTenderRepository } from "../support/InMemoryTenderRepository";
import { InMemoryUserRepository } from "../support/InMemoryUserRepository";

const at = (d: number) => new Date(TENDER_NOW.getTime() + d * 86_400_000);

describe("Award entity", () => {
  const base = { awardId: "a-1", tenderId: "t-1", evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1", createdBy: "u-1", now: at(0) };
  it("starts PendingApproval at version 1 and references (never copies) the report, bid and supplier", () => {
    const a = Award.create(base);
    expect(a.toProps()).toEqual({ awardId: "a-1", tenderId: "t-1", evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1", status: "PendingApproval", createdAt: at(0), createdBy: "u-1", updatedAt: at(0), version: 1 });
    expect(Object.keys(a.toProps())).not.toEqual(expect.arrayContaining(["score", "ranking", "summary"]));
  });
  it("requires every identifier and a valid time", () => {
    for (const bad of [{ awardId: "" }, { tenderId: " " }, { evaluationReportId: undefined }, { recommendedBidId: "" }, { selectedSupplierId: "a b" }, { createdBy: "" }, { now: new Date("x") }]) {
      expect(catchError(() => Award.create({ ...base, ...bad } as never))).toBeInstanceOf(InvalidAwardDataException);
    }
  });
  it("rejects stored data with an unknown status or bad version, and has no transition out of PendingApproval", () => {
    const props = Award.create(base).toProps();
    expect(catchError(() => Award.restore({ ...props, status: "Awarded" as never }))).toBeInstanceOf(InvalidAwardDataException);
    expect(catchError(() => Award.restore({ ...props, version: 0 }))).toBeInstanceOf(InvalidAwardDataException);
    const a = Award.create(base);
    expect(a.canTransitionTo("PendingApproval")).toBe(false);
    expect(catchError(() => toAward({ _id: "a", ...props, createdAt: "garbage" as never, awardId: undefined } as never))).toBeInstanceOf(AwardRepositoryException);
  });
  it("keeps its references immutable and unshared", () => {
    const a = Award.create(base);
    expect(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(a), "tenderId")?.set).toBeUndefined();
    const props = a.toProps();
    props.tenderId = "hacked";
    props.createdAt.setFullYear(1999);
    expect(a.tenderId).toBe("t-1");
    expect(a.toProps().createdAt).toEqual(at(0));
    expect(() => { (a as unknown as { tenderId: string }).tenderId = "x"; }).toThrow();
  });
});

function repositorySuite(name: string, make: () => AwardRepositoryInterface) {
  describe(`AwardRepositoryInterface: ${name}`, () => {
    const award = (id: string, tenderId = "t-1", minutes = 0, supplier = "s-1") => Award.create({ awardId: id, tenderId, evaluationReportId: `r-${tenderId}`, recommendedBidId: `b-${id}`, selectedSupplierId: supplier, createdBy: "u", now: new Date(TENDER_NOW.getTime() + minutes * 60_000) });
    it("round-trips and finds by id and by tender", async () => {
      const repo = make();
      const a = award("a-1");
      await repo.create(a);
      expect((await repo.findById("a-1"))?.toJSON()).toEqual(a.toJSON());
      expect((await repo.findByTenderId("t-1"))?.awardId).toBe("a-1");
      expect(await repo.findByTenderId("t-2")).toBeNull();
      expect(await repo.findById("none")).toBeNull();
    });
    it("allows only one pending award per tender, even for concurrent creation", async () => {
      const repo = make();
      await repo.create(award("a-1"));
      expect(await catchAsyncError(() => repo.create(award("a-2")))).toBeInstanceOf(DuplicateAwardException);
      await repo.create(award("a-3", "t-2"));
      const race = await Promise.allSettled([repo.create(award("r-1", "t-9")), repo.create(award("r-2", "t-9"))]);
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((race.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(DuplicateAwardException);
    });
    it("lists newest first with tender, supplier and status filters and paging", async () => {
      const repo = make();
      await repo.create(award("old", "t-1", 0, "s-1"));
      await repo.create(award("mid", "t-2", 10, "s-2"));
      await repo.create(award("new", "t-3", 20, "s-1"));
      expect((await repo.findAll()).map((a) => a.awardId)).toEqual(["new", "mid", "old"]);
      expect((await repo.findAll({ selectedSupplierId: "s-1" })).map((a) => a.awardId)).toEqual(["new", "old"]);
      expect((await repo.findAll({ tenderId: "t-2" })).map((a) => a.awardId)).toEqual(["mid"]);
      expect(await repo.findAll({ status: "PendingApproval", limit: 1, skip: 1 })).toHaveLength(1);
    });
  });
}
repositorySuite("in-memory", () => new InMemoryAwardRepository());
repositorySuite("Mongo repository on a fake collection (not a real MongoDB)", () => new MongoAwardRepository(fakeConnection(new FakeMongoCollection())));

describe("Mongo award repository index and error behaviour (fake collection)", () => {
  it("declares a unique index on tenderId that applies ONLY to PendingApproval awards", async () => {
    const collection = new FakeMongoCollection();
    const repo = new MongoAwardRepository(fakeConnection(collection));
    await repo.findById("x");
    expect(collection.indexes.find((i) => i.name === "tenderId_pending_unique")).toMatchObject({ spec: { tenderId: 1 }, unique: true, partialFilterExpression: { status: "PendingApproval" } });
    // The fake honours the partial filter like MongoDB: a document with a later (non-pending) status may share the tender, a second pending one may not.
    await collection.insertOne({ _id: "later", tenderId: "t-1", evaluationReportId: "r-1", status: "Rejected" });
    await collection.insertOne({ _id: "later-2", tenderId: "t-1", evaluationReportId: "r-2", status: "Rejected" });
    await collection.insertOne({ _id: "p-1", tenderId: "t-1", evaluationReportId: "r-3", status: "PendingApproval" });
    await expect(collection.insertOne({ _id: "p-2", tenderId: "t-1", evaluationReportId: "r-4", status: "PendingApproval" })).rejects.toMatchObject({ code: 11000 });
  });
  it("turns driver failures into a safe DatabaseOperationException and corrupt documents into AwardRepositoryException", async () => {
    const collection = new FakeMongoCollection();
    const repo = new MongoAwardRepository(fakeConnection(collection));
    await collection.insertOne({ _id: "bad", tenderId: "t", status: "Weird" });
    expect(await catchAsyncError(() => repo.findById("bad"))).toBeInstanceOf(AwardRepositoryException);
    collection.failWith = new Error("mongodb://user:pw@host lost");
    const error = await catchAsyncError(() => repo.findAll());
    expect(error).toBeInstanceOf(DatabaseOperationException);
    expect(error.message).not.toMatch(/pw@host/);
  });
});

// ───────────── CreateAwardUseCase ─────────────
const allow: AwardCreationPolicyInterface = { canCreateAward: async () => true };
async function world(policy: AwardCreationPolicyInterface = allow, options: ScenarioOptions = {}) {
  const repos = { users: new InMemoryUserRepository(), roles: new InMemoryRoleRepository(), tenders: new InMemoryTenderRepository(), bids: new InMemoryBidRepository(), suppliers: new InMemorySupplierRepository(), reports: new InMemoryEvaluationReportRepository() };
  await new SeedRolesUseCase(repos.roles).execute();
  const awards = new InMemoryAwardRepository();
  const s = await buildAwardScenario(repos, options);
  const actor = await addUser(repos, "Administrator");
  const create = new CreateAwardUseCase(repos.users, repos.roles, repos.tenders, repos.reports, repos.bids, repos.suppliers, awards, policy, () => TENDER_NOW);
  return { repos, awards, s, actor, create, run: (extra: object = {}) => create.execute({ actingUserId: actor.userId, tenderId: s.tenderId, ...extra }) };
}
const reasonOf = async (p: Promise<unknown>) => ((await catchAsyncError(() => p)) as AwardPreconditionException).details?.reason;

describe("CreateAwardUseCase", () => {
  it("creates a PendingApproval award whose bid, supplier and report are DERIVED from stored records", async () => {
    const w = await world();
    const reportId = (await w.repos.reports.findByTenderId(w.s.tenderId))!.reportId;
    const award = await w.run();
    expect(award).toMatchObject({ tenderId: w.s.tenderId, evaluationReportId: reportId, recommendedBidId: w.s.bid.bidId, selectedSupplierId: w.s.supplier.supplierId, status: "PendingApproval", createdBy: w.actor.userId, version: 1 });
    expect((await w.awards.findByTenderId(w.s.tenderId))?.awardId).toBe(award.awardId);
    expect((await w.repos.tenders.findById(w.s.tenderId))?.status).toBe("Closed"); // the tender is untouched
  });
  it("ignores any bid, supplier or report the caller tries to supply", async () => {
    const w = await world();
    const award = await w.run({ recommendedBidId: w.s.rival.bidId, selectedSupplierId: "rival-supplier", evaluationReportId: "forged", status: "Awarded" });
    expect(award).toMatchObject({ recommendedBidId: w.s.bid.bidId, selectedSupplierId: w.s.supplier.supplierId, status: "PendingApproval" });
    expect(award.evaluationReportId).not.toBe("forged");
  });
  it("refuses an unknown tender and a tender that is not Closed", async () => {
    const w = await world();
    expect(await catchAsyncError(() => w.run({ tenderId: "ghost" }))).toBeInstanceOf(TenderNotFoundException);
    expect(await catchAsyncError(() => w.run({ tenderId: "" }))).toBeInstanceOf(InvalidAwardDataException);
    for (const tenderStatus of ["Published", "Awarded"] as const) {
      const v = await world(allow, { tenderStatus });
      expect(await catchAsyncError(() => v.run())).toBeInstanceOf(InvalidTenderStatusException);
      expect(await v.awards.findAll()).toEqual([]);
    }
  });
  it("refuses a missing report, a report of another tender, and an incomplete or invalid report", async () => {
    expect(await reasonOf((await world(allow, { withReport: false })).run())).toBe("EVALUATION_REPORT_NOT_FOUND");
    const w = await world();
    const real = (await w.repos.reports.findByTenderId(w.s.tenderId))!;
    const foreignReport = { ...real, tenderId: "other-tender", reportId: real.reportId, recommendedBidId: real.recommendedBidId, ranking: real.ranking };
    const other = new CreateAwardUseCase(w.repos.users, w.repos.roles, w.repos.tenders, { create: async () => real, findAllByTenderId: async () => [], findByTenderIdAndVersion: async () => null, findByTenderId: async () => foreignReport as never }, w.repos.bids, w.repos.suppliers, w.awards, allow);
    expect(await reasonOf(other.execute({ actingUserId: w.actor.userId, tenderId: w.s.tenderId }))).toBe("REPORT_TENDER_MISMATCH");
    expect(await reasonOf((await world(allow, { extraUnfinishedRow: true })).run())).toBe("REPORT_INCOMPLETE");
    for (const rankingPatch of [{ qualified: false }, { tied: true }, { rank: 2 }, { rank: null }]) {
      expect(await reasonOf((await world(allow, { rankingPatch })).run())).toBe("RECOMMENDATION_NOT_TOP_RANKED");
    }
    expect(await reasonOf((await world(allow, { recommend: "none" })).run())).toBe("NO_RECOMMENDED_BID");
  });
  it("refuses a recommended bid that is not the top-ranked, belongs to another tender, does not exist, or is withdrawn", async () => {
    expect(await reasonOf((await world(allow, { recommend: "rival" })).run())).toBe("RECOMMENDATION_NOT_TOP_RANKED");
    expect(await reasonOf((await world(allow, { recommend: "foreign" })).run())).toBe("RECOMMENDATION_NOT_TOP_RANKED");
    expect(await reasonOf((await world(allow, { recommend: "ghost" })).run())).toBe("RECOMMENDATION_NOT_TOP_RANKED");
    expect(await reasonOf((await world(allow, { bidWithdrawn: true })).run())).toBe("BID_WITHDRAWN");
  });
  it("detects a bid of another tender even when the report snapshot was made to point at it", async () => {
    const w = await world();
    const real = (await w.repos.reports.findByTenderId(w.s.tenderId))!;
    const tampered = { tenderId: real.tenderId, reportId: real.reportId, recommendedBidId: w.s.foreign.bidId, ranking: real.ranking.map((r) => ({ ...r, bidId: r.rank === 1 ? w.s.foreign.bidId : r.bidId })) };
    const uc = new CreateAwardUseCase(w.repos.users, w.repos.roles, w.repos.tenders, { create: async () => real, findAllByTenderId: async () => [], findByTenderIdAndVersion: async () => null, findByTenderId: async () => tampered as never }, w.repos.bids, w.repos.suppliers, w.awards, allow);
    expect(await reasonOf(uc.execute({ actingUserId: w.actor.userId, tenderId: w.s.tenderId }))).toBe("BID_TENDER_MISMATCH");
    const ghost = { ...tampered, recommendedBidId: "no-such-bid", ranking: real.ranking.map((r) => ({ ...r, bidId: r.rank === 1 ? "no-such-bid" : r.bidId })) };
    const uc2 = new CreateAwardUseCase(w.repos.users, w.repos.roles, w.repos.tenders, { create: async () => real, findAllByTenderId: async () => [], findByTenderIdAndVersion: async () => null, findByTenderId: async () => ghost as never }, w.repos.bids, w.repos.suppliers, w.awards, allow);
    expect(await reasonOf(uc2.execute({ actingUserId: w.actor.userId, tenderId: w.s.tenderId }))).toBe("BID_NOT_FOUND");
  });
  it("refuses a supplier mismatch between the report snapshot and the bid", async () => {
    expect(await reasonOf((await world(allow, { rankingSupplierId: "someone-else" })).run())).toBe("SUPPLIER_MISMATCH");
  });
  it("refuses a missing, Rejected or inactive-account supplier, and accepts Pending and Verified ones", async () => {
    expect(await reasonOf((await world(allow, { noSupplierProfile: true })).run())).toBe("SUPPLIER_NOT_FOUND");
    expect(await reasonOf((await world(allow, { supplierVerification: "Rejected" })).run())).toBe("SUPPLIER_INELIGIBLE");
    expect(await reasonOf((await world(allow, { supplierAccountStatus: "Inactive" })).run())).toBe("SUPPLIER_INELIGIBLE");
    for (const supplierVerification of ["Pending", "Verified"] as const) await expect((await world(allow, { supplierVerification })).run()).resolves.toBeDefined();
  });
  it("refuses a second pending award, and of two concurrent creations only one succeeds", async () => {
    const w = await world();
    await w.run();
    expect(await catchAsyncError(() => w.run())).toBeInstanceOf(DuplicateAwardException);
    const v = await world();
    const results = await Promise.allSettled([v.run(), v.run()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(DuplicateAwardException);
    expect(await v.awards.findAll()).toHaveLength(1);
  });
  it("is unavailable under the closed policy, and refused for missing, unknown or inactive actors and a refusing policy", async () => {
    const closed = await world(new ClosedAwardCreationPolicy());
    for (const roleName of ["Administrator", "Procurement Broker", "Evaluation Committee", "Supplier"]) {
      const actor = await addUser(closed.repos, roleName);
      expect(await catchAsyncError(() => closed.create.execute({ actingUserId: actor.userId, tenderId: closed.s.tenderId }))).toBeInstanceOf(UnauthorizedAccessException);
    }
    expect(await closed.awards.findAll()).toEqual([]);
    const w = await world({ canCreateAward: async (a) => a.roleName === "Procurement Broker" });
    const inactive = await addUser(w.repos, "Procurement Broker", "Inactive");
    for (const id of [w.actor.userId, inactive.userId, "ghost", "", undefined as unknown as string]) {
      expect(await catchAsyncError(() => w.create.execute({ actingUserId: id, tenderId: w.s.tenderId }))).toBeInstanceOf(UnauthorizedAccessException);
    }
    const broker = await addUser(w.repos, "Procurement Broker");
    await expect(w.create.execute({ actingUserId: broker.userId, tenderId: w.s.tenderId })).resolves.toBeDefined(); // only a policy decision grants it
    expect(await w.awards.findAll()).toHaveLength(1);
  });
  it("fails closed: policy and storage errors propagate and nothing is created", async () => {
    const throwing = await world({ canCreateAward: async () => { throw new Error("policy down"); } });
    await expect(throwing.run()).rejects.toThrow("policy down");
    const w = await world();
    const broken = new CreateAwardUseCase(w.repos.users, w.repos.roles, w.repos.tenders, { create: async () => { throw new Error("x"); }, findAllByTenderId: async () => [], findByTenderIdAndVersion: async () => null, findByTenderId: async () => { throw new Error("report store down"); } }, w.repos.bids, w.repos.suppliers, w.awards, allow);
    await expect(broken.execute({ actingUserId: w.actor.userId, tenderId: w.s.tenderId })).rejects.toThrow("report store down");
    const brokenAwards = new CreateAwardUseCase(w.repos.users, w.repos.roles, w.repos.tenders, w.repos.reports, w.repos.bids, w.repos.suppliers, { ...w.awards, findAllByTenderId: async () => [], findByTenderIdAndVersion: async () => null, findByTenderId: async () => { throw new Error("award store down"); } } as never, allow);
    await expect(brokenAwards.execute({ actingUserId: w.actor.userId, tenderId: w.s.tenderId })).rejects.toThrow("award store down");
    expect(await w.awards.findAll()).toEqual([]);
  });
});
