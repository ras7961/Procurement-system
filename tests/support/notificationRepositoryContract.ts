import { describe, expect, it } from "vitest";
import { Notification } from "@/entities/Notification";
import { WorkflowEvent } from "@/entities/WorkflowEvent";
import type { NotificationRepositoryInterface } from "@/interfaces/repositories/NotificationRepositoryInterface";
import type { WorkflowEventRepositoryInterface } from "@/interfaces/repositories/WorkflowEventRepositoryInterface";
import { TENDER_NOW } from "./fixtures";

const SEC = 1000;
export const makeEvent = (key: string, createdAt = TENDER_NOW) =>
  WorkflowEvent.create({ eventId: `id-${key}`, type: "bid.submitted", entityType: "bid", entityId: key, references: { bidId: key }, actorUserId: null, occurredAt: createdAt, now: createdAt });
export const makeNote = (id: string, user: string, eventId: string, at = TENDER_NOW) =>
  Notification.create({ notificationId: id, recipientUserId: user, eventId, type: "bid.submitted", relatedEntityType: "bid", relatedEntityId: "b", title: "T", message: "M", now: at });

/** The behaviour every WorkflowEventRepositoryInterface implementation must have (run against in-memory, fake-collection Mongo and REAL Mongo). */
export function runWorkflowEventContract(label: string, create: () => WorkflowEventRepositoryInterface | Promise<WorkflowEventRepositoryInterface>) {
  describe(`workflow event repository: ${label}`, () => {
    it("records once per key; a second record returns the existing event", async () => {
      const repo = await create();
      const first = await repo.record(makeEvent("k1"));
      const dup = await repo.record(WorkflowEvent.create({ ...makeEvent("k1").toProps(), eventId: "other-id", now: TENDER_NOW }));
      expect(first.created).toBe(true);
      expect(dup.created).toBe(false);
      expect(dup.event.eventId).toBe("id-k1");
      expect((await repo.countByStatus()).Pending).toBe(1);
    });
    it("claims atomically: exactly one of several simultaneous claims wins; stale versions lose", async () => {
      const repo = await create();
      await repo.record(makeEvent("k2"));
      const [ev] = await repo.findClaimable(TENDER_NOW, 10);
      const results = await Promise.all([1, 2, 3, 4].map(() => repo.claim(ev!, TENDER_NOW, 60 * SEC)));
      expect(results.filter((r) => r !== null)).toHaveLength(1);
      expect((await repo.findClaimable(TENDER_NOW, 10))).toHaveLength(0);
    });
    it("claimable = Pending and due, or Processing with an expired lease; oldest first; limited", async () => {
      const repo = await create();
      await repo.record(makeEvent("b", new Date(TENDER_NOW.getTime() + 2 * SEC)));
      await repo.record(makeEvent("a", new Date(TENDER_NOW.getTime() + SEC)));
      await repo.record(makeEvent("future", new Date(TENDER_NOW.getTime() + 3600 * SEC)));
      const now = new Date(TENDER_NOW.getTime() + 10 * SEC);
      expect((await repo.findClaimable(now, 10)).map((e) => e.entityId)).toEqual(["a", "b"]);
      expect(await repo.findClaimable(now, 1)).toHaveLength(1);
      const [first] = await repo.findClaimable(now, 1);
      const claimed = (await repo.claim(first!, now, 30 * SEC))!;
      expect(claimed).toMatchObject({ status: "Processing", attempts: 1 });
      expect((await repo.findClaimable(new Date(now.getTime() + 10 * SEC), 10)).map((e) => e.entityId)).toEqual(["b"]);
      expect((await repo.findClaimable(new Date(now.getTime() + 31 * SEC), 10)).map((e) => e.entityId).sort()).toEqual(["a", "b"]);
    });
    it("only the current claim holder can finish, retry or fail it", async () => {
      const repo = await create();
      await repo.record(makeEvent("k3"));
      const [ev] = await repo.findClaimable(TENDER_NOW, 1);
      const old = (await repo.claim(ev!, TENDER_NOW, 10 * SEC))!;
      const later = new Date(TENDER_NOW.getTime() + 20 * SEC);
      const current = (await repo.claim(old, later, 10 * SEC))!;
      expect(await repo.markProcessed(old, later)).toBe(false);
      expect(await repo.markRetry(old, later, "X")).toBe(false);
      expect(await repo.markFailed(old, "X", later)).toBe(false);
      expect(await repo.markRetry(current, new Date(later.getTime() + 60 * SEC), "DB")).toBe(true);
      expect((await repo.findByKey("bid.submitted:k3"))!.toProps()).toMatchObject({ status: "Pending", lastErrorCode: "DB", attempts: 2 });
    });
    it("processed events are purged by age; others never", async () => {
      const repo = await create();
      await repo.record(makeEvent("p1"));
      await repo.record(makeEvent("p2"));
      const [e1, e2] = await repo.findClaimable(TENDER_NOW, 10);
      const c1 = (await repo.claim(e1!, TENDER_NOW, 60 * SEC))!;
      await repo.claim(e2!, TENDER_NOW, 60 * SEC);
      expect(await repo.markProcessed(c1, TENDER_NOW)).toBe(true);
      expect(await repo.deleteProcessedBefore(new Date(TENDER_NOW.getTime() + SEC), 10)).toBe(1);
      expect(await repo.deleteProcessedBefore(new Date(TENDER_NOW.getTime() + SEC), 10)).toBe(0);
      expect((await repo.countByStatus())).toEqual({ Pending: 0, Processing: 1, Processed: 0, Failed: 0 });
    });
  });
}

/** The behaviour every NotificationRepositoryInterface implementation must have. */
export function runNotificationContract(label: string, create: () => NotificationRepositoryInterface | Promise<NotificationRepositoryInterface>) {
  describe(`notification repository: ${label}`, () => {
    it("is idempotent per (event, recipient), even when created concurrently", async () => {
      const repo = await create();
      const results = await Promise.all([1, 2, 3].map((i) => repo.createMany([makeNote(`n${i}`, "u1", "e1")])));
      expect(results.reduce((a, b) => a + b, 0)).toBe(1);
      expect(await repo.createMany([makeNote("n9", "u1", "e1"), makeNote("n10", "u2", "e1")])).toBe(1); // the other recipient of the same event is new
      expect(await repo.findByEvent("e1")).toHaveLength(2);
    });
    it("pages newest first with a stable cursor and never leaks another user's rows", async () => {
      const repo = await create();
      for (let i = 0; i < 5; i += 1) await repo.createMany([makeNote(`m${i}`, "u1", `e${i}`, new Date(TENDER_NOW.getTime() + i * SEC))]);
      await repo.createMany([makeNote("other", "u2", "eX", new Date(TENDER_NOW.getTime() + 99 * SEC))]);
      const p1 = await repo.findPageForUser("u1", { limit: 2 });
      expect(p1.items.map((n) => n.notificationId)).toEqual(["m4", "m3"]);
      const p2 = await repo.findPageForUser("u1", { limit: 2, cursor: p1.nextCursor! });
      expect(p2.items.map((n) => n.notificationId)).toEqual(["m2", "m1"]);
      const p3 = await repo.findPageForUser("u1", { limit: 2, cursor: p2.nextCursor! });
      expect(p3.items.map((n) => n.notificationId)).toEqual(["m0"]);
      expect(p3.nextCursor).toBeNull();
      expect(await repo.countUnread("u1")).toBe(5);
      expect(await repo.countUnread("u2")).toBe(1);
    });
    it("pages are stable for rows with the same timestamp", async () => {
      const repo = await create();
      for (const id of ["a", "b", "c", "d"]) await repo.createMany([makeNote(id, "u1", `e-${id}`)]);
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await repo.findPageForUser("u1", { limit: 1, cursor });
        seen.push(...page.items.map((n) => n.notificationId));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(seen.sort()).toEqual(["a", "b", "c", "d"]);
    });
    it("marks read conditionally and idempotently; another user's id is simply not found", async () => {
      const repo = await create();
      await repo.createMany([makeNote("n1", "u1", "e1")]);
      const t1 = new Date(TENDER_NOW.getTime() + SEC);
      expect(await repo.markRead("u2", "n1", t1)).toBeNull();
      expect(await repo.countUnread("u1")).toBe(1);
      const first = (await repo.markRead("u1", "n1", t1))!;
      const second = (await repo.markRead("u1", "n1", new Date(t1.getTime() + 5 * SEC)))!;
      expect(first.isRead).toBe(true);
      expect(second.toJSON().readAt).toBe(t1.toISOString()); // the first read time is kept
      expect(await repo.markRead("u1", "missing", t1)).toBeNull();
      expect(await repo.countUnread("u1")).toBe(0);
    });
    it("bulk and 'all' mark only the caller's unread rows and report how many changed", async () => {
      const repo = await create();
      await repo.createMany([makeNote("n1", "u1", "e1"), makeNote("n2", "u1", "e2"), makeNote("n3", "u1", "e3"), makeNote("x1", "u2", "e1")]);
      expect(await repo.markManyRead("u1", ["n1", "x1", "ghost", "n1"], TENDER_NOW)).toBe(1);
      expect(await repo.countUnread("u2")).toBe(1);
      expect(await repo.markAllRead("u1", TENDER_NOW, 100)).toBe(2);
      expect(await repo.markAllRead("u1", TENDER_NOW, 100)).toBe(0);
      expect((await repo.findPageForUser("u1", { limit: 10, unreadOnly: true })).items).toHaveLength(0);
      expect(await repo.countUnread("u2")).toBe(1);
    });
    it("two simultaneous mark-reads leave one consistent read time", async () => {
      const repo = await create();
      await repo.createMany([makeNote("n1", "u1", "e1")]);
      const [a, b] = await Promise.all([repo.markRead("u1", "n1", new Date(TENDER_NOW.getTime() + SEC)), repo.markRead("u1", "n1", new Date(TENDER_NOW.getTime() + 2 * SEC))]);
      expect(a!.isRead && b!.isRead).toBe(true);
      expect(await repo.countUnread("u1")).toBe(0);
    });
    it("retention deletes only notifications READ before the cut-off; unread ones are never deleted", async () => {
      const repo = await create();
      await repo.createMany([makeNote("old-read", "u1", "e1"), makeNote("old-unread", "u1", "e2"), makeNote("new-read", "u1", "e3", new Date(TENDER_NOW.getTime() + 100 * SEC))]);
      await repo.markRead("u1", "old-read", TENDER_NOW);
      await repo.markRead("u1", "new-read", new Date(TENDER_NOW.getTime() + 100 * SEC));
      expect(await repo.deleteReadBefore(new Date(TENDER_NOW.getTime() + 50 * SEC), 10)).toBe(1);
      expect((await repo.findPageForUser("u1", { limit: 10 })).items.map((n) => n.notificationId).sort()).toEqual(["new-read", "old-unread"]);
    });
  });
}
