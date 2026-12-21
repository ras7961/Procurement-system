import { describe, expect, it } from "vitest";
import { MongoNotificationRepository, NOTIFICATION_EVENT_RECIPIENT_INDEX } from "@/repositories/MongoNotificationRepository";
import { MongoWorkflowEventRepository, WORKFLOW_EVENT_KEY_INDEX } from "@/repositories/MongoWorkflowEventRepository";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { InMemoryNotificationRepository } from "../support/InMemoryNotificationRepository";
import { InMemoryWorkflowEventRepository } from "../support/InMemoryWorkflowEventRepository";
import { makeEvent, makeNote, runNotificationContract, runWorkflowEventContract } from "../support/notificationRepositoryContract";
import { TENDER_NOW } from "../support/fixtures";

// In-memory doubles and the Mongo repositories over a FAKE collection (NOT a real server). Real MongoDB: tests/integration/mongo-notifications.test.ts.
runWorkflowEventContract("in-memory", () => new InMemoryWorkflowEventRepository());
runWorkflowEventContract("Mongo repository (fake collection)", () => new MongoWorkflowEventRepository(fakeConnection(new FakeMongoCollection())));
runNotificationContract("in-memory", () => new InMemoryNotificationRepository());
runNotificationContract("Mongo repository (fake collection)", () => new MongoNotificationRepository(fakeConnection(new FakeMongoCollection())));

describe("Mongo repositories: indexes and stored shape", () => {
  it("creates the unique and query indexes once", async () => {
    const events = new FakeMongoCollection();
    const notes = new FakeMongoCollection();
    await new MongoWorkflowEventRepository(fakeConnection(events)).record(makeEvent("k"));
    await new MongoNotificationRepository(fakeConnection(notes)).createMany([makeNote("n", "u", "e")]);
    expect(events.indexes.map((i) => i.name).sort()).toEqual([WORKFLOW_EVENT_KEY_INDEX, "status_lockedUntil", "status_nextAttemptAt"].sort());
    expect(events.indexes.find((i) => i.name === WORKFLOW_EVENT_KEY_INDEX)).toMatchObject({ unique: true, spec: { eventKey: 1 } });
    expect(notes.indexes.find((i) => i.name === NOTIFICATION_EVENT_RECIPIENT_INDEX)).toMatchObject({ unique: true, spec: { eventId: 1, recipientUserId: 1 } });
    expect(notes.indexes.map((i) => i.name)).toEqual(expect.arrayContaining(["recipientUserId_createdAt", "recipientUserId_readAt_createdAt"]));
  });
  it("stores only identifiers, status fields and short fixed text (no free-form fields)", async () => {
    const events = new FakeMongoCollection();
    const notes = new FakeMongoCollection();
    await new MongoWorkflowEventRepository(fakeConnection(events)).record(makeEvent("k"));
    await new MongoNotificationRepository(fakeConnection(notes)).createMany([makeNote("n", "u", "e")]);
    expect(Object.keys([...events.documents.values()][0]!).sort()).toEqual(["_id", "actorUserId", "attempts", "createdAt", "entityId", "entityType", "eventKey", "lastErrorCode", "lockedUntil", "nextAttemptAt", "occurredAt", "processedAt", "references", "status", "type", "version"]);
    expect(Object.keys([...notes.documents.values()][0]!).sort()).toEqual(["_id", "createdAt", "eventId", "message", "readAt", "recipientUserId", "relatedEntityId", "relatedEntityType", "title", "type"]);
  });
  it("a stored document that no longer validates is reported as a database problem, not served", async () => {
    const notes = new FakeMongoCollection();
    const repo = new MongoNotificationRepository(fakeConnection(notes));
    await repo.createMany([makeNote("n", "u", "e")]);
    [...notes.documents.values()][0]!.title = "";
    await expect(repo.findPageForUser("u", { limit: 5 })).rejects.toMatchObject({ code: expect.stringMatching(/DATABASE/) });
  });
  it("a retired account.login notification from an earlier release stays readable and can be marked read", async () => {
    const notes = new FakeMongoCollection();
    const repo = new MongoNotificationRepository(fakeConnection(notes));
    await repo.createMany([makeNote("n", "u", "e")]);
    Object.assign([...notes.documents.values()][0]!, { type: "account.login", title: "New sign-in", message: "You signed in to your account." });
    const page = await repo.findPageForUser("u", { limit: 5 });
    expect(page.items[0]!.toJSON()).toMatchObject({ type: "account.login", title: "New sign-in" });
    expect(await repo.markAllRead("u", TENDER_NOW, 10)).toBe(1);
    expect(await repo.countUnread("u")).toBe(0);
  });
});
