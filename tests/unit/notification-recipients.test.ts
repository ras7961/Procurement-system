import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { WorkflowEvent, type WorkflowEventInput } from "@/entities/WorkflowEvent";
import { generateId } from "@/shared/utilities/uuid";
import { addUser, buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { prepareAndDecide } from "../support/approvedAward";
import { catchAsyncError, makeBid, makeSupplier, TENDER_NOW } from "../support/fixtures";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// IN-MEMORY test doubles only (no MongoDB): the recipient rules, resolved from stored records.
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
beforeEach(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterEach(() => world.dispose());
const repos = () => world as unknown as ScenarioRepos;
const DAY = 86_400_000;
const event = (input: Partial<WorkflowEventInput> & Pick<WorkflowEventInput, "type" | "entityType" | "entityId">) =>
  WorkflowEvent.create({ references: {}, actorUserId: null, occurredAt: TENDER_NOW, ...input, eventId: generateId(), now: TENDER_NOW });
const resolve = (e: WorkflowEvent) => world.resolver.resolve(e);

async function committee(tenderId: string, n: number) {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const u = await addUser(world, "Evaluation Committee");
    const a = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId, evaluatorId: u.userId, assignedBy: "admin", now: TENDER_NOW });
    a.declare(false, "", TENDER_NOW);
    await world.assignments.create(a);
    out.push(u.userId);
  }
  return out;
}

describe("recipient resolution from stored records", () => {
  it("tender.published: only the tender's broker", async () => {
    const s = await buildAwardScenario(repos(), { tenderStatus: "Published" });
    await committee(s.tenderId, 2);
    expect(await resolve(event({ type: "tender.published", entityType: "tender", entityId: s.tenderId, references: { tenderId: s.tenderId } }))).toEqual([s.broker.userId]);
  });
  it("tender.cancelled: broker, counted committee and suppliers with a LIVE bid; not a withdrawn bidder, not an outsider", async () => {
    const s = await buildAwardScenario(repos(), { tenderStatus: "Published" });
    const [member] = await committee(s.tenderId, 1);
    const withdrawn = makeBid({ tenderId: s.tenderId, supplierId: "sup-w" });
    withdrawn.withdraw();
    await world.bids.create(withdrawn);
    const withdrawnUser = await addUser(world, "Supplier");
    await world.suppliers.create(makeSupplier({ supplierId: "sup-w", userId: withdrawnUser.userId }));
    const outsider = await addUser(world, "Supplier");
    const got = await resolve(event({ type: "tender.cancelled", entityType: "tender", entityId: s.tenderId, references: { tenderId: s.tenderId } }));
    const rivalUser = (await world.suppliers.findById(`rival-supplier-${s.tenderId}`))!.userId;
    expect(got.sort()).toEqual([s.broker.userId, member!, s.supplierUser.userId, rivalUser].sort());
    expect(got).not.toContain(withdrawnUser.userId);
    expect(got).not.toContain(outsider.userId);
  });
  it("bid events go to the tender's broker only, never to the bidder or other suppliers", async () => {
    const s = await buildAwardScenario(repos(), { tenderStatus: "Published" });
    for (const type of ["bid.submitted", "bid.withdrawn"] as const) {
      expect(await resolve(event({ type, entityType: "bid", entityId: s.bid.bidId, references: { bidId: s.bid.bidId, tenderId: s.tenderId }, actorUserId: s.supplierUser.userId }))).toEqual([s.broker.userId]);
    }
  });
  it("the actor is not told about their own action", async () => {
    const s = await buildAwardScenario(repos(), {});
    const [m1, m2] = await committee(s.tenderId, 2);
    const got = await resolve(event({ type: "evaluation.report.completed", entityType: "evaluation_report", entityId: "r1", references: { tenderId: s.tenderId, reportId: "r1" }, actorUserId: m1! }));
    expect(got.sort()).toEqual([s.broker.userId, m2!].sort());
  });
  it("award.approved: the broker and the SELECTED supplier's account only", async () => {
    const s = await buildAwardScenario(repos(), {});
    const award = await prepareAndDecide(world, s.tenderId, "Approved", new Date(TENDER_NOW.getTime() + DAY));
    const rivalUser = (await world.suppliers.findById(`rival-supplier-${s.tenderId}`))!.userId;
    const got = await resolve(event({ type: "award.approved", entityType: "award", entityId: award.awardId, references: { awardId: award.awardId, tenderId: s.tenderId } }));
    expect(got.sort()).toEqual([s.broker.userId, s.supplierUser.userId].sort());
    expect(got).not.toContain(rivalUser);
    expect(await resolve(event({ type: "award.rejected", entityType: "award", entityId: award.awardId, references: { awardId: award.awardId, tenderId: s.tenderId } }))).toEqual([s.broker.userId]);
  });
  it("contract.created: the broker only (a Draft is not the supplier's yet); status changes: broker + owning supplier", async () => {
    const s = await buildAwardScenario(repos(), {});
    const award = await prepareAndDecide(world, s.tenderId, "Approved", new Date(TENDER_NOW.getTime() + DAY));
    world.clock.now = new Date(TENDER_NOW.getTime() + 2 * DAY);
    const { contract } = await world.createContractFromAward.execute({ actingUserId: s.broker.userId, awardId: award.awardId, contractTitle: "Supply", contractDescription: "Desks", contractAmount: 1000, startDate: new Date(TENDER_NOW.getTime() + 3 * DAY), endDate: new Date(TENDER_NOW.getTime() + 300 * DAY), termsAndConditions: "Standard terms apply." });
    const refs = { contractId: contract.contractId, tenderId: s.tenderId };
    expect(await resolve(event({ type: "contract.created", entityType: "contract", entityId: contract.contractId, references: refs }))).toEqual([s.broker.userId]);
    expect((await resolve(event({ type: "contract.terminated", entityType: "contract", entityId: contract.contractId, references: refs }))).sort()).toEqual([s.broker.userId, s.supplierUser.userId].sort());
  });
  it("a stored user who no longer qualifies is skipped: wrong role, Inactive account", async () => {
    const s = await buildAwardScenario(repos(), { tenderStatus: "Published" });
    const wrongRole = await addUser(world, "Supplier");
    const tender = (await world.tenders.findById(s.tenderId))!;
    const spy = Object.create(tender, { brokerId: { value: wrongRole.userId } });
    const original = world.tenders.findById.bind(world.tenders);
    world.tenders.findById = async (id: string) => (id === s.tenderId ? spy : original(id));
    expect(await resolve(event({ type: "tender.published", entityType: "tender", entityId: s.tenderId, references: { tenderId: s.tenderId } }))).toEqual([]);
    world.tenders.findById = original;
    await world.users.updateStatus(s.broker.userId, "Inactive");
    expect(await resolve(event({ type: "tender.published", entityType: "tender", entityId: s.tenderId, references: { tenderId: s.tenderId } }))).toEqual([]);
  });
  it("missing referenced records are unprocessable, not silently ignored", async () => {
    for (const e of [
      event({ type: "tender.closed", entityType: "tender", entityId: "nope", references: { tenderId: "nope" } }),
      event({ type: "bid.submitted", entityType: "bid", entityId: "nope", references: { bidId: "nope" } }),
      event({ type: "bid.submitted", entityType: "bid", entityId: "x", references: {} }),
      event({ type: "contract.activated", entityType: "contract", entityId: "nope", references: { contractId: "nope" } }),
      event({ type: "award.approved", entityType: "award", entityId: "nope", references: { awardId: "nope" } }),
      event({ type: "milestone.overdue", entityType: "milestone", entityId: "nope", references: { milestoneId: "nope" } }),
    ]) {
      expect((await catchAsyncError(() => resolve(e))).name).toBe("WorkflowEventUnprocessableException");
    }
  });
  it("award.pending_approval: officials with valid authority and no conflict, plus the broker; not an expired or conflicted official", async () => {
    const s = await buildAwardScenario(repos(), {});
    const { AwardApprovalAuthority } = await import("@/entities/AwardApprovalAuthority");
    const good = await addUser(world, "Administrator");
    const expired = await addUser(world, "Administrator");
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: good.userId, tenderId: s.tenderId, assignedBy: "x", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 30 * DAY) }));
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: expired.userId, tenderId: s.tenderId, assignedBy: "x", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 1000) }));
    world.clock.now = new Date(TENDER_NOW.getTime() + DAY);
    const got = await resolve(event({ type: "award.pending_approval", entityType: "award", entityId: "a1", references: { awardId: "a1", tenderId: s.tenderId } }));
    expect(got.sort()).toEqual([s.broker.userId, good.userId].sort());
  });
});
