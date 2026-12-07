import type { Notification } from "@/entities/Notification";
import type { NotificationPageQuery, NotificationRepositoryInterface } from "@/interfaces/repositories/NotificationRepositoryInterface";

/** In-memory stand-in (NOT MongoDB). Same scoping and idempotency rules as the real repository. */
export class InMemoryNotificationRepository implements NotificationRepositoryInterface {
  readonly items = new Map<string, Notification>();
  /** When set, createMany() fails once with this error (a stand-in for a database failure in the middle of processing). */
  failCreateWith: Error | null = null;
  async createMany(notifications: Notification[]) {
    if (this.failCreateWith) throw this.failCreateWith;
    let created = 0;
    for (const n of notifications) {
      if ([...this.items.values()].some((e) => e.eventId === n.eventId && e.recipientUserId === n.recipientUserId)) continue;
      this.items.set(n.notificationId, n);
      created += 1;
    }
    return created;
  }
  #sorted(userId: string, unreadOnly: boolean) {
    return [...this.items.values()].filter((n) => n.recipientUserId === userId && (!unreadOnly || !n.isRead))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.notificationId.localeCompare(a.notificationId));
  }
  async findPageForUser(userId: string, query: NotificationPageQuery) {
    let rows = this.#sorted(userId, query.unreadOnly === true);
    if (query.cursor !== undefined) {
      const [ms, ...rest] = Buffer.from(query.cursor, "base64url").toString("utf8").split("|");
      const id = rest.join("|");
      rows = rows.filter((n) => n.createdAt.getTime() < Number(ms) || (n.createdAt.getTime() === Number(ms) && n.notificationId < id));
    }
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return { items, nextCursor: rows.length > query.limit && last ? Buffer.from(`${last.createdAt.getTime()}|${last.notificationId}`).toString("base64url") : null };
  }
  async countUnread(userId: string) { return this.#sorted(userId, true).length; }
  async markRead(userId: string, notificationId: string, now: Date) {
    const n = this.items.get(notificationId);
    if (!n || n.recipientUserId !== userId) return null;
    if (n.isRead) return n;
    const { Notification } = await import("@/entities/Notification");
    const next = Notification.restore({ ...n.toProps(), readAt: now });
    this.items.set(notificationId, next);
    return next;
  }
  async markManyRead(userId: string, ids: string[], now: Date) {
    let marked = 0;
    for (const id of new Set(ids)) {
      const n = this.items.get(id);
      if (n && n.recipientUserId === userId && !n.isRead) { await this.markRead(userId, id, now); marked += 1; }
    }
    return marked;
  }
  async markAllRead(userId: string, now: Date, limit: number) {
    return this.markManyRead(userId, this.#sorted(userId, true).slice(0, limit).map((n) => n.notificationId), now);
  }
  async findByEvent(eventId: string) { return [...this.items.values()].filter((n) => n.eventId === eventId); }
  async deleteReadBefore(before: Date, limit: number) {
    const old = [...this.items.values()].filter((n) => n.isRead && (n.toProps().readAt as Date) < before).slice(0, limit);
    for (const n of old) this.items.delete(n.notificationId);
    return old.length;
  }
}
