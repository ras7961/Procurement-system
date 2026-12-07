import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Award } from "@/entities/Award";
import { AwardNotApprovedException, AwardNotFoundException, ContractOriginInvalidException, DuplicateContractException, UnauthorizedAccessException, TenderNotAwardedException } from "@/entities/exceptions";
import { EvaluationReport } from "@/entities/EvaluationReport";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { CreateContractFromAwardUseCase } from "@/usecases/contract/CreateContractFromAwardUseCase";
import { catchAsyncError, TENDER_NOW } from "../support/fixtures";
import { buildAwardScenario, addUser } from "../support/awardScenario";
import { prepareAndDecide } from "../support/approvedAward";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type World = Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let world: World;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

const D = (days: number) => new Date(TENDER_NOW.getTime() + days * 86_400_000);
const terms = { contractTitle: "Office furniture supply", contractDescription: "Desks and chairs", contractAmount: 100000, startDate: D(1), endDate: D(120), termsAndConditions: "Standard terms apply." };
const decisionAt = D(1);

/** The use case over the world's real in-memory repositories; `over` replaces single collaborators to simulate stored data that disagrees. */
function build(over: Partial<{ decisions: unknown; reports: unknown; bids: unknown; suppliers: unknown; tenders: unknown; contracts: unknown }> = {}) {
  return new CreateContractFromAwardUseCase(
    new AuthorizeUseCase(world.users, world.roles),
    (over.contracts ?? world.contracts) as never, world.awards, (over.decisions ?? world.awardDecisions) as never, (over.tenders ?? world.tenders) as never,
    (over.reports ?? world.reports) as never, (over.bids ?? world.bids) as never, (over.suppliers ?? world.suppliers) as never, world.users, () => D(2),
  );
}
async function approved(options: Parameters<typeof buildAwardScenario>[1] = {}) {
  const s = await buildAwardScenario(world, options);
  const award = await prepareAndDecide(world, s.tenderId, "Approved", decisionAt);
  return { ...s, awardId: award.awardId };
}
const as = (userId: string, awardId: string, extra = {}) => ({ actingUserId: userId, awardId, ...terms, ...extra });
/** A stored record that "disagrees": the real object with some getters overridden (entities expose getters only). */
const doctor = <T extends object>(real: T, patch: Record<string, unknown>): T => new Proxy(real, { get: (t, k, r) => (k in patch ? patch[k as string] : Reflect.get(t, k, k in patch ? r : t)) });
const rejects = async (p: Promise<unknown>) => catchAsyncError(() => p);

describe("CreateContractFromAwardUseCase: success", () => {
  it("derives supplier, bid, report, tender and broker from stored records and persists the origin", async () => {
    const s = await approved();
    const { contract, created } = await build().execute(as(s.broker.userId, s.awardId));
    expect(created).toBe(true);
    const award = (await world.awards.findById(s.awardId))!;
    expect(contract).toMatchObject({ awardId: s.awardId, tenderId: s.tenderId, supplierId: s.supplier.supplierId, bidId: s.bid.bidId, evaluationReportId: award.evaluationReportId, brokerId: s.broker.userId, status: "Draft" });
    expect((await world.contracts.findByAwardId(s.awardId))?.contractId).toBe(contract.contractId);
  });

  it("lets an Administrator create it for any broker's tender, and records the administrator as creator, brokerId stays the tender's", async () => {
    const s = await approved();
    const admin = await addUser(world, "Administrator");
    const { contract } = await build().execute(as(admin.userId, s.awardId));
    expect(contract.brokerId).toBe(s.broker.userId);
    expect(contract.history[0]).toMatchObject({ by: admin.userId });
  });

  it("an identical retry by the same caller returns the existing contract and writes nothing; a changed retry or another caller is a duplicate", async () => {
    const s = await approved();
    const uc = build();
    const first = await uc.execute(as(s.broker.userId, s.awardId));
    const again = await uc.execute(as(s.broker.userId, s.awardId));
    expect(again).toMatchObject({ created: false });
    expect(again.contract.contractId).toBe(first.contract.contractId);
    expect(await rejects(uc.execute(as(s.broker.userId, s.awardId, { contractAmount: 5 })))).toBeInstanceOf(DuplicateContractException);
    const admin = await addUser(world, "Administrator");
    expect(await rejects(uc.execute(as(admin.userId, s.awardId)))).toBeInstanceOf(DuplicateContractException);
  });

  it("two concurrent identical requests produce exactly one contract; two different callers: one wins, one is refused", async () => {
    const s = await approved();
    const uc = build();
    const [a, b] = await Promise.all([uc.execute(as(s.broker.userId, s.awardId)), uc.execute(as(s.broker.userId, s.awardId))]);
    expect(a.contract.contractId).toBe(b.contract.contractId);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);

    const t = await approved();
    const admin = await addUser(world, "Administrator");
    const results = await Promise.allSettled([uc.execute(as(t.broker.userId, t.awardId)), uc.execute(as(admin.userId, t.awardId))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(DuplicateContractException);
  });

  it("a persistence failure leaves no contract", async () => {
    const s = await approved();
    const failing = { ...world.contracts, findByAwardId: (id: string) => world.contracts.findByAwardId(id), findByTenderId: (id: string) => world.contracts.findByTenderId(id), create: async () => { throw new Error("disk full"); } };
    expect(await rejects(build({ contracts: failing }).execute(as(s.broker.userId, s.awardId)))).toBeInstanceOf(Error);
    expect(await world.contracts.findByAwardId(s.awardId)).toBeNull();
    expect((await build().execute(as(s.broker.userId, s.awardId))).created).toBe(true); // a later retry succeeds
  });
});

describe("CreateContractFromAwardUseCase: refusals (nothing is written)", () => {
  const none = async (tenderId: string) => expect(await world.contracts.findByTenderId(tenderId)).toBeNull();

  it("unknown or malformed award id", async () => {
    const s = await approved();
    expect(await rejects(build().execute(as(s.broker.userId, "no-such-award")))).toBeInstanceOf(AwardNotFoundException);
    expect(await rejects(build().execute(as(s.broker.userId, "  ")))).toBeInstanceOf(AwardNotFoundException);
  });

  it("pending, rejected and returned awards never produce a contract", async () => {
    for (const decision of [null, "Rejected", "ReturnedForReevaluation"] as const) {
      const s = await buildAwardScenario(world);
      const award = await prepareAndDecide(world, s.tenderId, decision, decisionAt);
      const e = await rejects(build().execute(as(s.broker.userId, award.awardId)));
      expect(e).toBeInstanceOf(AwardNotApprovedException);
      await none(s.tenderId);
    }
  });

  it("an Approved award whose decision is missing, not approved or inconsistent", async () => {
    const s = await approved();
    const reason = async (decisions: unknown) => ((await rejects(build({ decisions }).execute(as(s.broker.userId, s.awardId)))) as ContractOriginInvalidException);
    const real = (await world.awardDecisions.findByAwardId(s.awardId))[0]!;
    const fake = (rows: unknown[]) => ({ findByAwardId: async () => rows });
    const e1 = await reason(fake([]));
    expect(e1).toBeInstanceOf(ContractOriginInvalidException);
    expect(e1.details).toMatchObject({ reason: "DECISION_MISSING" });
    expect(((await reason(fake([real, real]))).details)).toMatchObject({ reason: "DECISION_MISSING" });
    expect(((await reason(fake([doctor(real, { decision: "Rejected" })]))).details)).toMatchObject({ reason: "DECISION_NOT_APPROVED" });
    expect(((await reason(fake([doctor(real, { selectedSupplierId: "someone-else" })]))).details)).toMatchObject({ reason: "DECISION_INCONSISTENT" });
    expect(((await reason(fake([doctor(real, { awardVersionAfter: 99 })]))).details)).toMatchObject({ reason: "DECISION_INCONSISTENT" });
    await none(s.tenderId);
  });

  it("an Awarded tender without an approved award cannot produce a contract; a tender that is not Awarded is refused", async () => {
    const s = await approved();
    const closed = { findById: async (id: string) => { const t = await world.tenders.findById(id); if (t) Object.defineProperty(t, "status", { get: () => "Closed" }); return t; } };
    expect(await rejects(build({ tenders: closed }).execute(as(s.broker.userId, s.awardId)))).toBeInstanceOf(TenderNotAwardedException);
    const gone = { findById: async (id: string) => (id === s.tenderId ? null : world.tenders.findById(id)) };
    expect(((await rejects(build({ tenders: gone }).execute(as(s.broker.userId, s.awardId)))) as ContractOriginInvalidException).details).toMatchObject({ reason: "TENDER_MISSING" });
    const pending = await buildAwardScenario(world, { tenderStatus: "Awarded" }); // Awarded tender, no award at all
    expect(await rejects(build().execute(as(pending.broker.userId, "none")))).toBeInstanceOf(AwardNotFoundException);
    await none(s.tenderId);
  });

  const originReason = async (s: { broker: { userId: string }; awardId: string }, over: Parameters<typeof build>[0]) =>
    ((await rejects(build(over).execute(as(s.broker.userId, s.awardId)))) as ContractOriginInvalidException).details;

  it("report mismatch: another report, another tender's report, or a different recommended bid", async () => {
    const s = await approved();
    const base = (await world.reports.findByTenderId(s.tenderId))!;
    for (const patch of [{ reportId: "other" }, { tenderId: "other-tender" }, { recommendedBidId: s.rival.bidId }]) {
      const doctored = doctor(base, patch);
      expect(await originReason(s, { reports: { findByTenderId: async () => doctored } })).toMatchObject({ reason: "REPORT_MISMATCH" });
    }
    expect(await originReason(s, { reports: { findByTenderId: async () => null } })).toMatchObject({ reason: "REPORT_MISMATCH" });
    expect(EvaluationReport).toBeDefined();
  });

  it("bid problems: missing, another tender's bid, another supplier's bid, withdrawn", async () => {
    const s = await approved();
    const real = (await world.bids.findById(s.bid.bidId))!;
    const withBid = (patch: object | null) => ({ bids: { findById: async () => (patch === null ? null : doctor(real, patch as Record<string, unknown>)) } });
    expect(await originReason(s, withBid(null))).toMatchObject({ reason: "BID_NOT_FOUND" });
    expect(await originReason(s, withBid({ tenderId: "other" }))).toMatchObject({ reason: "BID_TENDER_MISMATCH" });
    expect(await originReason(s, withBid({ supplierId: "other" }))).toMatchObject({ reason: "BID_SUPPLIER_MISMATCH" });
    const withdrawn = doctor(real, { isEligibleForEvaluation: () => false });
    expect(await originReason(s, { bids: { findById: async () => withdrawn } })).toMatchObject({ reason: "BID_WITHDRAWN" });
  });

  it("supplier problems: missing, Rejected, inactive account", async () => {
    const s = await approved();
    expect(await originReason(s, { suppliers: { findById: async () => null } })).toMatchObject({ reason: "SUPPLIER_NOT_FOUND" });
    await world.suppliers.updateVerificationStatus(s.supplier.supplierId, "Rejected");
    expect(await originReason(s, {})).toMatchObject({ reason: "SUPPLIER_INELIGIBLE" });
    const t = await approved();
    await world.users.updateStatus(t.supplierUser.userId, "Inactive");
    expect(await originReason(t, {})).toMatchObject({ reason: "SUPPLIER_INELIGIBLE" });
    await none(s.tenderId); await none(t.tenderId);
  });

  it("a Broker of another tender sees 'not found'; Supplier and Committee are forbidden", async () => {
    const s = await approved();
    const other = await addUser(world, "Procurement Broker");
    expect(await rejects(build().execute(as(other.userId, s.awardId)))).toBeInstanceOf(AwardNotFoundException);
    for (const role of ["Supplier", "Evaluation Committee"]) {
      const u = await addUser(world, role);
      expect(await rejects(build().execute(as(u.userId, s.awardId)))).toBeInstanceOf(UnauthorizedAccessException);
    }
    await none(s.tenderId);
  });

  it("client-supplied supplier or bid in the input is ignored by the use case (only award + terms are read)", async () => {
    const s = await approved();
    const { contract } = await build().execute(as(s.broker.userId, s.awardId, { supplierId: "evil", bidId: "evil", tenderId: "evil" }));
    expect(contract).toMatchObject({ supplierId: s.supplier.supplierId, bidId: s.bid.bidId, tenderId: s.tenderId });
    expect(Award).toBeDefined();
  });
});
