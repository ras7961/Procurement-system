import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Notification } from "@/entities/Notification";
import { buildEventKey, WorkflowEvent, WORKFLOW_EVENT_TYPES } from "@/entities/WorkflowEvent";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { BidSubmissionUseCase } from "@/usecases/bid/BidSubmissionUseCase";
import { TenderManagementUseCase } from "@/usecases/tender/TenderManagementUseCase";
import { WorkflowEventRecorder } from "@/usecases/notification/WorkflowEventRecorder";
import { NOTIFICATION_TEXT } from "@/usecases/notification/notificationTemplates";
import { generateId } from "@/shared/utilities/uuid";
import { addUser, buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { prepareAndDecide } from "../support/approvedAward";
import { catchAsyncError, makeSupplier, makeTender, TENDER_DEADLINE, TENDER_NOW } from "../support/fixtures";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";
import { InMemoryWorkflowEventRepository } from "../support/InMemoryWorkflowEventRepository";

// IN-MEMORY test doubles only (no MongoDB). They prove that the use cases announce committed workflow steps, with the right ids, once.
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
beforeEach(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterEach(() => world.dispose());
const repos = () => world as unknown as ScenarioRepos;
const DAY = 86_400_000;
const types = () => world.workflowEvents.all().map((e) => e.type);
const ofType = (t: string) => world.workflowEvents.all().filter((e) => e.type === t);
const authorize = () => new AuthorizeUseCase(world.users, world.roles);

describe("event and notification entities", () => {
  const base = { eventId: "e1", type: "tender.closed" as const, entityType: "tender" as const, entityId: "t1", references: { tenderId: "t1" }, actorUserId: "u1", occurredAt: TENDER_NOW, now: TENDER_NOW };
  it("builds a deterministic key and stores a valid Pending event", () => {
    const e = WorkflowEvent.create(base);
    expect(e.eventKey).toBe("tender.closed:t1");
    expect(buildEventKey({ type: "contract.suspended", entityId: "c1", discriminator: "v3" })).toBe("contract.suspended:c1:v3");
    expect(e.toProps()).toMatchObject({ status: "Pending", attempts: 0, version: 1, lockedUntil: null });
  });
  it("refuses unknown types, unknown reference keys, free-text references and bad actors", () => {
    expect(() => WorkflowEvent.create({ ...base, type: "tender.exploded" as never })).toThrow();
    expect(() => WorkflowEvent.create({ ...base, references: { secret: "x" } as never })).toThrow();
    expect(() => WorkflowEvent.create({ ...base, references: { tenderId: "has spaces" } })).toThrow();
    expect(() => WorkflowEvent.create({ ...base, actorUserId: "" })).toThrow();
    expect(() => WorkflowEvent.create({ ...base, entityId: "" })).toThrow();
  });
  it("every event type has a fixed, short, generic text with no digits, currency or names", () => {
    for (const type of WORKFLOW_EVENT_TYPES) {
      const text = NOTIFICATION_TEXT[type];
      expect(text, type).toBeDefined();
      expect(text.title.length).toBeLessThanOrEqual(120);
      expect(text.message.length).toBeLessThanOrEqual(300);
      expect(`${text.title} ${text.message}`).not.toMatch(/\d|\$|birr|score|price|justification/i);
    }
  });
  it("a notification starts unread, marks no recipient in its public JSON and bounds its text", () => {
    const n = Notification.create({ notificationId: "n1", recipientUserId: "u1", eventId: "e1", type: "tender.closed", relatedEntityType: "tender", relatedEntityId: "t1", title: "T", message: "M", now: TENDER_NOW });
    expect(n.isRead).toBe(false);
    expect(Object.keys(n.toJSON()).sort()).toEqual(["createdAt", "message", "notificationId", "read", "readAt", "relatedEntityId", "relatedEntityType", "title", "type"]);
    expect(() => Notification.create({ notificationId: "n1", recipientUserId: "u1", eventId: "e1", type: "tender.closed", relatedEntityType: "tender", relatedEntityId: "t1", title: "T", message: "x".repeat(301), now: TENDER_NOW })).toThrow();
  });
});

describe("WorkflowEventRecorder", () => {
  it("records once; the same event again is a duplicate, not a second row", async () => {
    const input = { type: "bid.submitted" as const, entityType: "bid" as const, entityId: "b1", references: { bidId: "b1", tenderId: "t1" }, actorUserId: "u1", occurredAt: TENDER_NOW };
    expect(await world.recorder.record(input)).toBe("recorded");
    expect(await world.recorder.record(input)).toBe("duplicate");
    expect(world.workflowEvents.all()).toHaveLength(1);
  });
  it("never throws: an invalid event is 'failed' and logged by type/code only", async () => {
    const result = await world.recorder.record({ type: "bid.submitted", entityType: "bid", entityId: "", references: {}, actorUserId: null, occurredAt: TENDER_NOW });
    expect(result).toBe("failed");
    expect(JSON.stringify(world.recorderWarnings)).not.toMatch(/password|secret/i);
  });
  it("retries a bounded number of times, then reports 'failed' without throwing", async () => {
    let calls = 0;
    const flaky = new InMemoryWorkflowEventRepository();
    const original = flaky.record.bind(flaky);
    flaky.record = async (e) => { calls += 1; if (calls < 3) throw new Error("db down"); return original(e); };
    const recorder = new WorkflowEventRecorder(flaky, { logWarning: () => undefined }, () => TENDER_NOW);
    expect(await recorder.record({ type: "bid.submitted", entityType: "bid", entityId: "b1", references: {}, actorUserId: null, occurredAt: TENDER_NOW })).toBe("recorded"); // 2 retries = 3 attempts
    calls = -100;
    expect(await recorder.record({ type: "bid.withdrawn", entityType: "bid", entityId: "b2", references: {}, actorUserId: null, occurredAt: TENDER_NOW })).toBe("failed");
    expect(calls).toBe(-97);
  });
});

describe("tender events", () => {
  it("announces publish, close and the cancellation of a PUBLISHED tender; a cancelled draft has no audience", async () => {
    const broker = await addUser(world, "Procurement Broker");
    const tenders = new TenderManagementUseCase(authorize(), world.tenders, world.users, world.roles, () => world.clock.now, undefined, world.recorder);
    const tender = makeTender({ brokerId: broker.userId });
    await world.tenders.create(tender);
    const input = { actingUserId: broker.userId, tenderId: tender.tenderId };
    world.clock.now = TENDER_NOW;
    await tenders.publishTender(input);
    world.clock.now = new Date(TENDER_DEADLINE.getTime() + 1000);
    await tenders.closeTender(input);
    expect(types()).toEqual(["tender.published", "tender.closed"]);
    expect(world.workflowEvents.all()[0]).toMatchObject({ entityType: "tender", entityId: tender.tenderId, actorUserId: broker.userId });

    const published = makeTender({ brokerId: broker.userId });
    await world.tenders.create(published);
    world.clock.now = TENDER_NOW;
    await tenders.publishTender({ actingUserId: broker.userId, tenderId: published.tenderId });
    await tenders.cancelTender({ actingUserId: broker.userId, tenderId: published.tenderId });
    expect(ofType("tender.cancelled")).toHaveLength(1);

    const draft = makeTender({ brokerId: broker.userId });
    await world.tenders.create(draft);
    await tenders.cancelTender({ actingUserId: broker.userId, tenderId: draft.tenderId });
    expect(ofType("tender.cancelled")).toHaveLength(1);
  });
  it("a refused operation announces nothing (only committed changes produce events)", async () => {
    const broker = await addUser(world, "Procurement Broker");
    const other = await addUser(world, "Procurement Broker");
    const tenders = new TenderManagementUseCase(authorize(), world.tenders, world.users, world.roles, () => world.clock.now, undefined, world.recorder);
    const tender = makeTender({ brokerId: broker.userId });
    await world.tenders.create(tender);
    await catchAsyncError(() => tenders.publishTender({ actingUserId: other.userId, tenderId: tender.tenderId }));
    expect(world.workflowEvents.all()).toHaveLength(0);
  });
  it("the business result is unchanged when the outbox is down", async () => {
    const broker = await addUser(world, "Procurement Broker");
    const tenders = new TenderManagementUseCase(authorize(), world.tenders, world.users, world.roles, () => world.clock.now, undefined, world.recorder);
    const tender = makeTender({ brokerId: broker.userId });
    await world.tenders.create(tender);
    world.workflowEvents.failRecordWith = new Error("outbox down");
    const dto = await tenders.publishTender({ actingUserId: broker.userId, tenderId: tender.tenderId });
    expect(dto.status).toBe("Published");
    expect((await world.tenders.findById(tender.tenderId))!.status).toBe("Published");
    expect(world.recorderWarnings.length).toBeGreaterThan(0);
  });
});

describe("bid events", () => {
  async function setup() {
    const broker = await addUser(world, "Procurement Broker");
    const supplierUser = await addUser(world, "Supplier");
    await world.suppliers.create(makeSupplier({ supplierId: "sup-1", userId: supplierUser.userId }));
    const tender = makeTender({ brokerId: broker.userId });
    tender.publish(TENDER_NOW);
    await world.tenders.create(tender);
    world.clock.now = TENDER_NOW;
    const bids = new BidSubmissionUseCase(authorize(), world.bids, world.tenders, world.suppliers, () => world.clock.now, undefined, world.assignments, world.recorder);
    return { broker, supplierUser, tender, bids };
  }
  const proposal = { technicalProposal: "We will deliver 40 desks and 80 chairs within 30 days.", financialProposal: 1000, supportingDocuments: ["doc-1"] };
  it("announces a submitted and a withdrawn bid with the bid and tender ids only", async () => {
    const s = await setup();
    const bid = await s.bids.submitBid({ actingUserId: s.supplierUser.userId, tenderId: s.tender.tenderId, ...proposal });
    await s.bids.withdrawBid({ actingUserId: s.supplierUser.userId, bidId: bid.bidId });
    expect(types()).toEqual(["bid.submitted", "bid.withdrawn"]);
    const submitted = world.workflowEvents.all()[0]!;
    expect(submitted.references).toEqual({ bidId: bid.bidId, tenderId: s.tender.tenderId });
    expect(JSON.stringify(submitted.toProps())).not.toMatch(/1000|desks/);
  });
  it("a duplicate bid (refused) announces nothing more; a failed outbox does not fail the bid", async () => {
    const s = await setup();
    await s.bids.submitBid({ actingUserId: s.supplierUser.userId, tenderId: s.tender.tenderId, ...proposal });
    const error = await catchAsyncError(() => s.bids.submitBid({ actingUserId: s.supplierUser.userId, tenderId: s.tender.tenderId, ...proposal }));
    expect(error.name).toBe("DuplicateBidException");
    expect(types()).toEqual(["bid.submitted"]);
    const other = await addUser(world, "Supplier");
    await world.suppliers.create(makeSupplier({ supplierId: "sup-2", userId: other.userId }));
    world.workflowEvents.failRecordWith = new Error("outbox down");
    const bid = await s.bids.submitBid({ actingUserId: other.userId, tenderId: s.tender.tenderId, ...proposal });
    expect((await world.bids.findById(bid.bidId))?.status).toBe("Submitted");
  });
});

describe("award, reevaluation and contract events", () => {
  const terms = (days = 1) => ({ contractTitle: "Office furniture supply", contractDescription: "Desks and chairs", contractAmount: 100000, startDate: new Date(TENDER_NOW.getTime() + days * DAY), endDate: new Date(TENDER_NOW.getTime() + 120 * DAY), termsAndConditions: "Standard terms apply." });
  it("award.pending_approval is announced once when the award is prepared, and again only as a duplicate", async () => {
    const s = await buildAwardScenario(repos(), {});
    const award = await world.prepareAward.prepare(s.tenderId);
    await world.prepareAward.prepare(s.tenderId);
    expect(ofType("award.pending_approval")).toHaveLength(1);
    expect(ofType("award.pending_approval")[0]).toMatchObject({ entityId: award.awardId, actorUserId: null });
  });
  it.each([["approve", "award.approved"], ["reject", "award.rejected"], ["returnForReevaluation", "award.returned"]] as const)("a recorded %s decision is announced as %s", async (decision, type) => {
    const s = await buildAwardScenario(repos(), {});
    const award = await world.prepareAward.prepare(s.tenderId);
    const official = await addUser(world, "Administrator");
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: official.userId, tenderId: s.tenderId, assignedBy: "x", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 30 * DAY) }));
    await world.decideAward[decision]({ actingUserId: official.userId, awardId: award.awardId, justification: "Reviewed the report carefully." });
    expect(ofType(type)).toHaveLength(1);
    expect(ofType(type)[0]).toMatchObject({ actorUserId: official.userId, entityId: award.awardId });
    expect(JSON.stringify(ofType(type)[0]!.toProps())).not.toMatch(/Reviewed the report/);
  });
  it("a REFUSED decision announces nothing", async () => {
    const s = await buildAwardScenario(repos(), {});
    const award = await world.prepareAward.prepare(s.tenderId);
    const nobody = await addUser(world, "Administrator");
    const error = await catchAsyncError(() => world.decideAward.approve({ actingUserId: nobody.userId, awardId: award.awardId, justification: "Because." }));
    expect(error.name).toBeTruthy();
    expect(types()).toEqual(["award.pending_approval"]);
  });
  it("contract.created, then each status change once per version (suspend then resume are different events)", async () => {
    const s = await buildAwardScenario(repos(), {});
    const award = await prepareAndDecide(world, s.tenderId, "Approved", new Date(TENDER_NOW.getTime() + DAY));
    world.clock.now = new Date(TENDER_NOW.getTime() + 2 * DAY);
    const { contract } = await world.createContractFromAward.execute({ actingUserId: s.broker.userId, awardId: award.awardId, ...terms() });
    await world.createContractFromAward.execute({ actingUserId: s.broker.userId, awardId: award.awardId, ...terms() }); // identical retry
    expect(ofType("contract.created")).toHaveLength(1);
    const { ContractAdministrationUseCase } = await import("@/usecases/contract/ContractAdministrationUseCase");
    const admin = new ContractAdministrationUseCase(authorize(), world.contracts, world.milestones, world.amendments, world.suppliers, () => world.clock.now, undefined, world.recorder);
    for (const action of ["activate", "suspend", "resume", "terminate"] as const) await admin.changeStatus({ actingUserId: s.broker.userId, contractId: contract.contractId, action, reason: "Needed." });
    expect(types().filter((t) => t.startsWith("contract."))).toEqual(["contract.created", "contract.activated", "contract.suspended", "contract.resumed", "contract.terminated"]);
    expect(new Set(world.workflowEvents.all().map((e) => e.eventKey)).size).toBe(world.workflowEvents.all().length);
  });
  it("a recovered (interrupted) decision is re-announced by reconciliation with the SAME key, so it is never doubled", async () => {
    const s = await buildAwardScenario(repos(), {});
    const award = await world.prepareAward.prepare(s.tenderId);
    const official = await addUser(world, "Administrator");
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: official.userId, tenderId: s.tenderId, assignedBy: "x", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 30 * DAY) }));
    world.awardDecisions.failAt = "awardUpdate";
    await catchAsyncError(() => world.decideAward.reject({ actingUserId: official.userId, awardId: award.awardId, justification: "Reviewed." }));
    world.awardDecisions.failAt = null;
    expect(ofType("award.rejected")).toHaveLength(0); // the original request never reached the announcement
    const { AwardReconciliationUseCase } = await import("@/usecases/award/AwardReconciliationUseCase");
    const run = () => new AwardReconciliationUseCase(world.awardDecisions, world.awards, world.reports, world.reevaluations, world.prepareAward, () => world.clock.now, undefined, world.recorder).run();
    await run();
    expect(ofType("award.rejected")).toHaveLength(1);
    expect(ofType("award.rejected")[0]).toMatchObject({ actorUserId: official.userId });
    await run();
    expect(ofType("award.rejected")).toHaveLength(1);
  });
});
