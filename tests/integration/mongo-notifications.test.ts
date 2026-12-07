import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoBidRepository } from "@/repositories/MongoBidRepository";
import { MongoNotificationRepository } from "@/repositories/MongoNotificationRepository";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { MongoSupplierRepository } from "@/repositories/MongoSupplierRepository";
import { MongoTenderRepository } from "@/repositories/MongoTenderRepository";
import { MongoUserRepository } from "@/repositories/MongoUserRepository";
import { MongoWorkflowEventRepository } from "@/repositories/MongoWorkflowEventRepository";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { NotificationUseCase } from "@/usecases/notification/NotificationUseCase";
import { NotificationRecipientResolver } from "@/usecases/notification/NotificationRecipientResolver";
import { DEFAULT_NOTIFICATION_POLICY, ProcessWorkflowEventsUseCase } from "@/usecases/notification/ProcessWorkflowEventsUseCase";
import { WorkflowEventRecorder } from "@/usecases/notification/WorkflowEventRecorder";
import { addUser, buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { TENDER_NOW } from "../support/fixtures";
import { makeNote, runNotificationContract, runWorkflowEventContract } from "../support/notificationRepositoryContract";

/**
 * REAL MongoDB tests for Stage 7 (outbox + notifications). Run only against servers named by
 *   MONGODB_TEST_REPLICA_URI (replica set)   MONGODB_TEST_STANDALONE_URI (standalone)
 * and SKIPPED otherwise (never reported as passed). Each test builds its own throw-away database. The Stage 7 repositories use single-document
 * atomic operations only, so the SAME tests run on both topologies. Collaborators the scenarios do not touch are not created.
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Notification tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}

for (const target of TARGETS) {
  const uri = target.uri;
  describe.skipIf(uri === null)(`REAL MongoDB (${target.name}): Stage 7`, () => {
    runWorkflowEventContract(`REAL MongoDB ${target.name}`, () => new MongoWorkflowEventRepository(connect(uri!)));
    runNotificationContract(`REAL MongoDB ${target.name}`, () => new MongoNotificationRepository(connect(uri!)));

    it("the unique indexes exist and reject duplicates at the database level", async () => {
      const connection = connect(uri!);
      const notifications = new MongoNotificationRepository(connection);
      await notifications.createMany([makeNote("n1", "u1", "e1")]);
      const db = await connection.getDatabase();
      await new MongoWorkflowEventRepository(connection).countByStatus(); // creates the outbox indexes
      const note = await db.collection("notifications").indexes();
      const events = await db.collection("workflow_events").indexes();
      expect(note.find((i) => i.name === "eventId_recipientUserId_unique")).toMatchObject({ unique: true, key: { eventId: 1, recipientUserId: 1 } });
      expect(events.find((i) => i.name === "eventKey_unique")).toMatchObject({ unique: true, key: { eventKey: 1 } });
      await expect(db.collection("notifications").insertOne({ _id: "raw", eventId: "e1", recipientUserId: "u1" } as never)).rejects.toMatchObject({ code: 11000 });
    });

    it("end to end on real collections: record -> process (3 workers at once) -> one notification per recipient, none twice; the user use case is scoped", async () => {
      const connection = connect(uri!);
      const users = new MongoUserRepository(connection);
      const roles = new MongoRoleRepository(connection);
      const tenders = new MongoTenderRepository(connection);
      const bids = new MongoBidRepository(connection);
      const suppliers = new MongoSupplierRepository(connection);
      await new SeedRolesUseCase(roles).execute();
      const repos = { users, roles, tenders, bids, suppliers } as unknown as ScenarioRepos;
      const outbox = new MongoWorkflowEventRepository(connection);
      const notifications = new MongoNotificationRepository(connection);
      const clock = { now: TENDER_NOW };
      const recorder = new WorkflowEventRecorder(outbox, { logWarning: () => undefined }, () => clock.now);
      const brokers = [] as Array<Awaited<ReturnType<typeof buildAwardScenario>>>;
      for (let i = 0; i < 12; i += 1) {
        const s = await buildAwardScenario(repos, { tenderStatus: "Published", withReport: false });
        brokers.push(s);
        const input = { type: "bid.submitted" as const, entityType: "bid" as const, entityId: s.bid.bidId, references: { bidId: s.bid.bidId, tenderId: s.tenderId }, actorUserId: null, occurredAt: TENDER_NOW };
        expect(await recorder.record(input)).toBe("recorded");
        expect(await recorder.record(input)).toBe("duplicate"); // the same event again is not stored twice
      }
      const unused = undefined as never;
      const resolver = new NotificationRecipientResolver(new AuthorizeUseCase(users, roles), tenders, bids, suppliers, unused, unused, unused, unused, unused);
      const runner = () => new ProcessWorkflowEventsUseCase(outbox, notifications, resolver, recorder, { findDueBetween: async () => [] } as never, unused, DEFAULT_NOTIFICATION_POLICY, () => clock.now);
      const runs = await Promise.all([runner().run(), runner().run(), runner().run()]);
      expect(runs.reduce((n, r) => n + r.processed, 0)).toBe(12);
      expect(runs.reduce((n, r) => n + r.failed + r.retried, 0)).toBe(0);
      expect(await outbox.countByStatus()).toEqual({ Pending: 0, Processing: 0, Processed: 12, Failed: 0 });
      const own = new NotificationUseCase(notifications, () => clock.now);
      for (const s of brokers) {
        const mine = await own.list({ actingUserId: s.broker.userId });
        expect(mine.notifications).toHaveLength(1);
        expect(mine.unreadCount).toBe(1);
        expect(mine.notifications[0]).toMatchObject({ type: "bid.submitted", relatedEntityType: "bid", relatedEntityId: s.bid.bidId });
        const supplierUserId = (await suppliers.findById(s.supplier.supplierId))!.userId;
        expect((await own.list({ actingUserId: supplierUserId })).notifications).toHaveLength(0); // the bidder is not told about its own bid event
        const stranger = (await addUser(repos, "Procurement Broker")).userId;
        const foreign = await own.markRead({ actingUserId: stranger, notificationId: mine.notifications[0]!.notificationId }).catch((e) => e);
        expect(foreign.code).toBe("NOTIFICATION_NOT_FOUND");
        expect((await own.unreadCount({ actingUserId: s.broker.userId })).unreadCount).toBe(1);
        expect((await own.markRead({ actingUserId: s.broker.userId, notificationId: mine.notifications[0]!.notificationId })).unreadCount).toBe(0);
      }
    });

    it("crash recovery on real storage: a claimed-then-abandoned event is recovered after its lease and notifies exactly once", async () => {
      const connection = connect(uri!);
      const users = new MongoUserRepository(connection);
      const roles = new MongoRoleRepository(connection);
      const tenders = new MongoTenderRepository(connection);
      const bids = new MongoBidRepository(connection);
      const suppliers = new MongoSupplierRepository(connection);
      await new SeedRolesUseCase(roles).execute();
      const repos = { users, roles, tenders, bids, suppliers } as unknown as ScenarioRepos;
      const outbox = new MongoWorkflowEventRepository(connection);
      const notifications = new MongoNotificationRepository(connection);
      const clock = { now: TENDER_NOW };
      const recorder = new WorkflowEventRecorder(outbox, { logWarning: () => undefined }, () => clock.now);
      const s = await buildAwardScenario(repos, { tenderStatus: "Published", withReport: false });
      await recorder.record({ type: "bid.submitted", entityType: "bid", entityId: s.bid.bidId, references: { bidId: s.bid.bidId, tenderId: s.tenderId }, actorUserId: null, occurredAt: TENDER_NOW });
      const [event] = await outbox.findClaimable(TENDER_NOW, 5);
      await outbox.claim(event!, TENDER_NOW, 60_000); // a worker claimed it and died
      const unused = undefined as never;
      const resolver = new NotificationRecipientResolver(new AuthorizeUseCase(users, roles), tenders, bids, suppliers, unused, unused, unused, unused, unused);
      const runner = () => new ProcessWorkflowEventsUseCase(outbox, notifications, resolver, recorder, { findDueBetween: async () => [] } as never, unused, DEFAULT_NOTIFICATION_POLICY, () => clock.now);
      expect((await runner().run()).inspected).toBe(0);
      clock.now = new Date(TENDER_NOW.getTime() + 61_000);
      expect(await runner().run()).toMatchObject({ processed: 1, notificationsCreated: 1 });
      expect(await runner().run()).toMatchObject({ inspected: 0 });
      expect(await notifications.countUnread(s.broker.userId)).toBe(1);
    });
  });
}
