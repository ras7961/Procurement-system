import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkflowEvent } from "@/entities/WorkflowEvent";
import { ContractAdministrationUseCase } from "@/usecases/contract/ContractAdministrationUseCase";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { prepareAndDecide } from "../support/approvedAward";
import { TENDER_NOW } from "../support/fixtures";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// IN-MEMORY test doubles only (no MongoDB): they prove the processor's rules. The same atomic claim and idempotent-create rules are exercised
// against a real MongoDB in tests/integration/mongo-notifications.test.ts.
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
beforeEach(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterEach(() => world.dispose());
const repos = () => world as unknown as ScenarioRepos;
const DAY = 86_400_000;
const SECOND = 1000;

async function pendingBidEvent() {
  const s = await buildAwardScenario(repos(), { tenderStatus: "Published" });
  await world.recorder.record({ type: "bid.submitted", entityType: "bid", entityId: s.bid.bidId, references: { bidId: s.bid.bidId, tenderId: s.tenderId }, actorUserId: (await world.suppliers.findById(s.supplier.supplierId))!.userId, occurredAt: TENDER_NOW });
  return s;
}
const only = () => world.workflowEvents.all()[0]!;

describe("processing", () => {
  it("turns a recorded event into one notification per eligible recipient and marks it Processed", async () => {
    const s = await pendingBidEvent();
    const summary = await world.runner().run();
    expect(summary).toMatchObject({ inspected: 1, processed: 1, notificationsCreated: 1, failed: 0, retried: 0, lostClaims: 0, skipped: false });
    expect([...world.notifications.items.values()].map((n) => n.recipientUserId)).toEqual([s.broker.userId]); // the broker only: no supplier is told about a rival's bid
    expect(only()).toMatchObject({ status: "Processed" });
    expect(summary.outbox).toEqual({ Pending: 0, Processing: 0, Processed: 1, Failed: 0 });
  });

  it("is idempotent: processing the same event again (a retry, a restart) creates nothing new", async () => {
    await pendingBidEvent();
    await world.runner().run();
    const before = world.notifications.items.size;
    const e = only();
    world.workflowEvents.events.set(e.eventId, WorkflowEvent.restore({ ...e.toProps(), status: "Pending", version: e.version + 1, processedAt: null }));
    const again = await world.runner().run();
    expect(again).toMatchObject({ processed: 1, notificationsCreated: 0 });
    expect(world.notifications.items.size).toBe(before);
  });

  it("recoverable failure: retried with a later time and exponential backoff, then succeeds without duplicates", async () => {
    await pendingBidEvent();
    world.notifications.failCreateWith = new Error("database hiccup");
    const first = await world.runner().run();
    expect(first).toMatchObject({ retried: 1, failed: 0, processed: 0 });
    expect(first.failures).toEqual([{ eventId: only().eventId, type: "bid.submitted", recoverable: true, code: "UNEXPECTED_ERROR" }]);
    expect(only().toProps()).toMatchObject({ status: "Pending", attempts: 1, lastErrorCode: "UNEXPECTED_ERROR" });
    expect(only().toProps().nextAttemptAt.getTime()).toBe(TENDER_NOW.getTime() + 30 * SECOND);
    world.notifications.failCreateWith = null;
    expect((await world.runner().run()).inspected).toBe(0); // not due yet
    world.clock.now = new Date(TENDER_NOW.getTime() + 31 * SECOND);
    expect(await world.runner().run()).toMatchObject({ processed: 1, notificationsCreated: 1 });
    expect(world.notifications.items.size).toBe(1);
  });

  it("an account.daily_summary event notifies the account owner (the actor) and nobody else, with fixed text", async () => {
    const s = await pendingBidEvent(); // seeds users; its own event is not what this checks
    await world.recorder.record({ type: "account.daily_summary", entityType: "user", entityId: s.broker.userId, discriminator: "2025-01-01", actorUserId: s.broker.userId, occurredAt: TENDER_NOW });
    await world.runner().run();
    const mine = [...world.notifications.items.values()].map((n) => n.toJSON()).filter((n) => n.type === "account.daily_summary");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: "Daily briefing", relatedEntityType: "user" });
    expect([...world.notifications.items.values()].find((n) => n.type === "account.daily_summary")!.recipientUserId).toBe(s.broker.userId);
  });

  it("gives up after the attempt limit: Failed, with a code, for an operator", async () => {
    await pendingBidEvent();
    world.notifications.failCreateWith = new Error("still down");
    let last = await world.runner({ maxAttempts: 3 }).run();
    for (let i = 0; i < 3; i += 1) {
      world.clock.now = new Date(world.clock.now.getTime() + DAY);
      last = await world.runner({ maxAttempts: 3 }).run();
    }
    expect(only().toProps()).toMatchObject({ status: "Failed", lastErrorCode: "MAX_ATTEMPTS_EXCEEDED" });
    expect(last.outbox.Failed).toBe(1);
    world.clock.now = new Date(world.clock.now.getTime() + DAY);
    expect((await world.runner({ maxAttempts: 3 }).run()).inspected).toBe(0); // a Failed event is not picked up again
  });

  it("unrecoverable (the tender is gone): Failed at once, never retried, and the other events in the run are still processed", async () => {
    await world.recorder.record({ type: "tender.closed", entityType: "tender", entityId: "ghost", references: { tenderId: "ghost" }, actorUserId: null, occurredAt: TENDER_NOW });
    await pendingBidEvent();
    const summary = await world.runner().run();
    expect(summary).toMatchObject({ inspected: 2, processed: 1, failed: 1, retried: 0 });
    expect(summary.failures).toEqual([{ eventId: expect.any(String), type: "tender.closed", recoverable: false, code: "WORKFLOW_EVENT_UNPROCESSABLE" }]);
    expect(world.workflowEvents.all().find((e) => e.type === "tender.closed")!.status).toBe("Failed");
  });

  it("crash recovery: an event claimed by a worker that died is untouched until its lease expires, then processed exactly once", async () => {
    await pendingBidEvent();
    const claimed = await world.workflowEvents.claim(only(), world.clock.now, 120 * SECOND); // the 'crashed' worker took it and never finished
    expect(claimed!.status).toBe("Processing");
    expect((await world.runner().run()).inspected).toBe(0);
    world.clock.now = new Date(TENDER_NOW.getTime() + 121 * SECOND);
    const recovered = await world.runner().run();
    expect(recovered).toMatchObject({ inspected: 1, processed: 1, notificationsCreated: 1 });
    expect(only().attempts).toBe(2);
    expect(world.notifications.items.size).toBe(1);
  });

  it("a crash AFTER the notifications were created but before the event was marked: the re-run creates no duplicates", async () => {
    const s = await pendingBidEvent();
    const claimed = (await world.workflowEvents.claim(only(), world.clock.now, 120 * SECOND))!;
    const { Notification } = await import("@/entities/Notification");
    await world.notifications.createMany([Notification.create({ notificationId: "n-pre", recipientUserId: s.broker.userId, eventId: claimed.eventId, type: "bid.submitted", relatedEntityType: "bid", relatedEntityId: s.bid.bidId, title: "Bid submitted", message: "A bid was submitted on one of your tenders.", now: TENDER_NOW })]);
    world.clock.now = new Date(TENDER_NOW.getTime() + 121 * SECOND);
    expect(await world.runner().run()).toMatchObject({ processed: 1, notificationsCreated: 0 });
    expect(world.notifications.items.size).toBe(1);
  });

  it("a worker whose lease expired cannot overwrite the worker that took over (lost claim)", async () => {
    await pendingBidEvent();
    const first = (await world.workflowEvents.claim(only(), TENDER_NOW, 10 * SECOND))!;
    const later = new Date(TENDER_NOW.getTime() + 20 * SECOND);
    const second = (await world.workflowEvents.claim(only(), later, 10 * SECOND))!;
    expect(await world.workflowEvents.markProcessed(first, later)).toBe(false);
    expect(await world.workflowEvents.markRetry(first, later, "X")).toBe(false);
    expect(await world.workflowEvents.markFailed(first, "X", later)).toBe(false);
    expect(await world.workflowEvents.claim(first, later, 10 * SECOND)).toBeNull();
    expect(await world.workflowEvents.markProcessed(second, later)).toBe(true);
  });

  it("several workers at once: every event is handled by exactly one, nobody is notified twice", async () => {
    for (let i = 0; i < 6; i += 1) await pendingBidEvent();
    const runs = await Promise.all([world.runner().run(), world.runner().run(), world.runner().run()]);
    expect(runs.reduce((n, r) => n + r.processed, 0)).toBe(6);
    expect(world.notifications.items.size).toBe(6);
    expect(new Set([...world.notifications.items.values()].map((n) => `${n.eventId}|${n.recipientUserId}`)).size).toBe(6);
    expect(world.workflowEvents.all().every((e) => e.status === "Processed")).toBe(true);
  });

  it("stops at an event boundary when asked to, leaving the rest Pending", async () => {
    for (let i = 0; i < 4; i += 1) await pendingBidEvent();
    let calls = 0;
    const summary = await world.runner().run({ shouldContinue: () => { calls += 1; return calls <= 4; } });
    expect(summary.stoppedEarly).toBe(true);
    expect(summary.processed).toBeLessThan(4);
    expect((await world.workflowEvents.countByStatus()).Processing).toBe(0);
  });

  it("retention removes old Processed events and old READ notifications, never unread ones", async () => {
    await pendingBidEvent();
    await world.runner().run();
    const note = [...world.notifications.items.values()][0]!;
    world.clock.now = new Date(TENDER_NOW.getTime() + 200 * DAY);
    const unread = await world.runner().run();
    expect(unread.eventsPurged).toBe(1);
    expect(unread.notificationsPurged).toBe(0); // still unread
    expect(world.notifications.items.has(note.notificationId)).toBe(true);
    await world.notifications.markRead(note.recipientUserId, note.notificationId, world.clock.now);
    world.clock.now = new Date(world.clock.now.getTime() + 100 * DAY);
    expect((await world.runner().run()).notificationsPurged).toBe(1);
  });
});

describe("milestone reminders", () => {
  async function contractWithMilestone(dueInDays: number) {
    const s = await buildAwardScenario(repos(), {});
    const award = await prepareAndDecide(world, s.tenderId, "Approved", new Date(TENDER_NOW.getTime() + DAY));
    world.clock.now = new Date(TENDER_NOW.getTime() + 2 * DAY);
    const { contract } = await world.createContractFromAward.execute({ actingUserId: s.broker.userId, awardId: award.awardId, contractTitle: "Supply", contractDescription: "Desks", contractAmount: 1000, startDate: new Date(TENDER_NOW.getTime() + 3 * DAY), endDate: new Date(TENDER_NOW.getTime() + 300 * DAY), termsAndConditions: "Standard terms apply." });
    const admin = new ContractAdministrationUseCase(new AuthorizeUseCase(world.users, world.roles), world.contracts, world.milestones, world.amendments, world.suppliers, () => world.clock.now, undefined, world.recorder);
    await admin.changeStatus({ actingUserId: s.broker.userId, contractId: contract.contractId, action: "activate" });
    const milestone = await admin.createMilestone({ actingUserId: s.broker.userId, contractId: contract.contractId, milestoneName: "Delivery", description: "First batch", dueDate: new Date(world.clock.now.getTime() + dueInDays * DAY), paymentAmount: 100 });
    return { s, contract, admin, milestone };
  }
  it("records an upcoming reminder once, and tells the broker and the supplier (not rivals)", async () => {
    const { s, milestone } = await contractWithMilestone(3);
    const first = await world.runner().run();
    expect(first.remindersRecorded).toBe(1);
    expect((await world.runner().run()).remindersRecorded).toBe(0); // idempotent per milestone and due date
    const supplierUser = (await world.suppliers.findById(s.supplier.supplierId))!.userId;
    const recipients = [...world.notifications.items.values()].filter((n) => n.type === "milestone.upcoming").map((n) => n.recipientUserId).sort();
    expect(recipients).toEqual([s.broker.userId, supplierUser].sort());
    expect([...world.notifications.items.values()].find((n) => n.type === "milestone.upcoming")!.toJSON()).toMatchObject({ relatedEntityType: "contract", relatedEntityId: milestone.contractId });
    void milestone;
  });
  it("records an overdue reminder once the due date has passed", async () => {
    await contractWithMilestone(3);
    world.clock.now = new Date(world.clock.now.getTime() + 5 * DAY); // now 2 days overdue
    expect((await world.runner().run()).remindersRecorded).toBe(1);
    expect(world.workflowEvents.all().map((e) => e.type)).toContain("milestone.overdue");
    expect((await world.runner().run()).remindersRecorded).toBe(0);
  });
  it("no reminder for a milestone overdue longer than the look-back, or for a contract that is not Active", async () => {
    const { s, admin, contract } = await contractWithMilestone(3);
    world.clock.now = new Date(world.clock.now.getTime() + 60 * DAY);
    expect((await world.runner().run()).remindersRecorded).toBe(0); // 57 days overdue: older than the 30-day look-back
    world.clock.now = new Date(world.clock.now.getTime() - 55 * DAY); // 2 days overdue again
    await admin.changeStatus({ actingUserId: s.broker.userId, contractId: contract.contractId, action: "suspend", reason: "Dispute." });
    expect((await world.runner().run()).remindersRecorded).toBe(0);
  });
  it("a milestone that is far in the future gets no reminder yet", async () => {
    await contractWithMilestone(30);
    expect((await world.runner().run()).remindersRecorded).toBe(0);
  });
  it("a reminder whose contract was suspended after it was recorded notifies nobody (processed, not failed)", async () => {
    const { s, admin, contract, milestone } = await contractWithMilestone(3);
    await world.recorder.record({ type: "milestone.upcoming", entityType: "milestone", entityId: milestone.milestoneId, references: { milestoneId: milestone.milestoneId, contractId: contract.contractId }, actorUserId: null, occurredAt: world.clock.now, discriminator: "x" });
    await admin.changeStatus({ actingUserId: s.broker.userId, contractId: contract.contractId, action: "suspend", reason: "Dispute." });
    const before = world.notifications.items.size;
    const summary = await world.runner().run();
    expect(summary).toMatchObject({ failed: 0, retried: 0 });
    expect([...world.notifications.items.values()].filter((n) => n.type === "milestone.upcoming")).toHaveLength(0);
    expect(world.notifications.items.size).toBeGreaterThanOrEqual(before);
  });
});
