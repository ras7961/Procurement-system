import { Notification, type NotificationProps } from "@/entities/Notification";
import { DatabaseOperationException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { NotificationPage, NotificationPageQuery, NotificationRepositoryInterface } from "@/interfaces/repositories/NotificationRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const NOTIFICATIONS_COLLECTION = "notifications";
export const NOTIFICATION_EVENT_RECIPIENT_INDEX = "eventId_recipientUserId_unique";
export const NOTIFICATION_USER_LIST_INDEX = "recipientUserId_createdAt";
export const NOTIFICATION_USER_UNREAD_INDEX = "recipientUserId_readAt_createdAt";

type Doc = Omit<NotificationProps, "notificationId"> & { _id: string };
type StringKeyed = Record<string, unknown>;
const toDoc = (n: Notification): Doc => { const { notificationId, ...rest } = n.toProps(); return { _id: notificationId, ...rest }; };
function fromDoc(d: Doc): Notification {
  try {
    const { _id, ...rest } = d;
    return Notification.restore({ notificationId: _id, ...rest });
  } catch (error) {
    throw new DatabaseOperationException({ cause: error, details: { reason: "stored notification is invalid" } });
  }
}

function encodeCursor(n: Notification): string {
  return Buffer.from(`${n.createdAt.getTime()}|${n.notificationId}`).toString("base64url");
}
function decodeCursor(cursor: string): { at: Date; id: string } | null {
  try {
    const [ms, ...rest] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    const at = new Date(Number(ms));
    const id = rest.join("|");
    return Number.isNaN(at.getTime()) || id === "" ? null : { at, id };
  } catch {
    return null;
  }
}

/**
 * MongoDB implementation of NotificationRepositoryInterface. Unique (eventId, recipientUserId) makes notification creation idempotent;
 * every read and write filters on the recipient id; "mark read" is one conditional update on `readAt: null` (atomic, idempotent).
 * Pages are keyset pages (createdAt desc, _id desc), so they stay stable while new notifications arrive.
 */
export class MongoNotificationRepository implements NotificationRepositoryInterface {
  readonly #db: CollectionRunner<StringKeyed>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<StringKeyed>(connection, options.collectionName ?? NOTIFICATIONS_COLLECTION, [
      { key: { eventId: 1, recipientUserId: 1 }, name: NOTIFICATION_EVENT_RECIPIENT_INDEX, unique: true },
      { key: { recipientUserId: 1, createdAt: -1, _id: -1 }, name: NOTIFICATION_USER_LIST_INDEX },
      { key: { recipientUserId: 1, readAt: 1, createdAt: -1 }, name: NOTIFICATION_USER_UNREAD_INDEX },
    ]);
  }

  createMany(notifications: Notification[]) {
    return this.#db.run(async (c) => {
      let created = 0;
      for (const notification of notifications) {
        try {
          await c.insertOne(toDoc(notification) as never);
          created += 1;
        } catch (error) {
          if (!isDuplicateKeyOn(error, "eventId", NOTIFICATION_EVENT_RECIPIENT_INDEX)) throw error; // already created by an earlier attempt
        }
      }
      return created;
    });
  }

  findPageForUser(userId: string, query: NotificationPageQuery): Promise<NotificationPage> {
    const limit = Math.min(Math.max(Math.trunc(query.limit), 1), 100);
    const cursor = query.cursor === undefined ? null : decodeCursor(query.cursor);
    return this.#db.run(async (c) => {
      const filter: StringKeyed = { recipientUserId: userId };
      if (query.unreadOnly) filter.readAt = null;
      if (cursor !== null) filter.$or = [{ createdAt: { $lt: cursor.at } }, { createdAt: cursor.at, _id: { $lt: cursor.id } }];
      const docs = await c.find(filter as never).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).toArray();
      const items = docs.slice(0, limit).map((d) => fromDoc(d as unknown as Doc));
      return { items, nextCursor: docs.length > limit && items.length > 0 ? encodeCursor(items[items.length - 1]!) : null };
    });
  }

  countUnread(userId: string) {
    return this.#db.run((c) => c.countDocuments({ recipientUserId: userId, readAt: null } as never));
  }

  markRead(userId: string, notificationId: string, now: Date) {
    return this.#db.run(async (c) => {
      const updated = await c.findOneAndUpdate({ _id: notificationId, recipientUserId: userId, readAt: null } as never, { $set: { readAt: now } } as never, { returnDocument: "after" });
      if (updated) return fromDoc(updated as unknown as Doc);
      const existing = await c.findOne({ _id: notificationId, recipientUserId: userId } as never); // already read (idempotent), or not this user's
      return existing ? fromDoc(existing as unknown as Doc) : null;
    });
  }

  async markManyRead(userId: string, notificationIds: string[], now: Date) {
    let marked = 0;
    for (const id of new Set(notificationIds)) {
      const before = await this.#unreadExists(userId, id);
      if (!before) continue;
      const result = await this.markRead(userId, id, now);
      if (result !== null) marked += 1;
    }
    return marked;
  }

  #unreadExists(userId: string, id: string) {
    return this.#db.run(async (c) => (await c.findOne({ _id: id, recipientUserId: userId, readAt: null } as never)) !== null);
  }

  async markAllRead(userId: string, now: Date, limit: number) {
    const page = await this.findPageForUser(userId, { unreadOnly: true, limit: Math.min(Math.max(Math.trunc(limit), 1), 100) });
    return this.markManyRead(userId, page.items.map((n) => n.notificationId), now);
  }

  findByEvent(eventId: string) {
    return this.#db.run(async (c) => (await c.find({ eventId } as never).sort({ createdAt: 1, _id: 1 }).toArray()).map((d) => fromDoc(d as unknown as Doc)));
  }

  deleteReadBefore(before: Date, limit: number) {
    const n = Math.min(Math.max(Math.trunc(limit), 1), 1000);
    return this.#db.run(async (c) => {
      const old = await c.find({ readAt: { $lt: before } } as never).sort({ createdAt: 1, _id: 1 }).limit(n).toArray();
      if (old.length === 0) return 0;
      return (await c.deleteMany({ _id: { $in: old.map((d) => d._id) } } as never)).deletedCount;
    });
  }
}
