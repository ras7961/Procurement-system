import { InvalidNotificationException, UnauthorizedAccessException } from "@/entities/exceptions";
import type { NotificationRepositoryInterface } from "@/interfaces/repositories/NotificationRepositoryInterface";
import { NotificationNotFoundException } from "@/entities/exceptions";

export const DEFAULT_NOTIFICATION_PAGE_SIZE = 20;
export const MAX_NOTIFICATION_PAGE_SIZE = 100;
export const MAX_BULK_READ_IDS = 100;

/**
 * Stage 7: what a signed-in user can do with THEIR OWN notifications: list (paginated), count unread, mark one read, mark several read, mark
 * all (up to 100 at a time) read. The user id comes from the authenticated session ONLY and every repository call is scoped by it, so a user
 * can never see, count or change another user's notification; an id that is not theirs behaves exactly like one that does not exist.
 * No permission is involved (a notification is informational and grants nothing); an unknown or inactive account is refused upstream by the session check.
 */
export class NotificationUseCase {
  constructor(private readonly notifications: NotificationRepositoryInterface, private readonly now: () => Date = () => new Date()) {}

  async list(input: { actingUserId: string; unreadOnly?: boolean; limit?: number; cursor?: string }) {
    const userId = this.#user(input?.actingUserId);
    const page = await this.notifications.findPageForUser(userId, { unreadOnly: input.unreadOnly === true, limit: input.limit ?? DEFAULT_NOTIFICATION_PAGE_SIZE, cursor: input.cursor });
    return { notifications: page.items.map((n) => n.toJSON()), nextCursor: page.nextCursor, unreadCount: await this.notifications.countUnread(userId) };
  }

  async unreadCount(input: { actingUserId: string }) {
    return { unreadCount: await this.notifications.countUnread(this.#user(input?.actingUserId)) };
  }

  async markRead(input: { actingUserId: string; notificationId: string }) {
    const userId = this.#user(input?.actingUserId);
    if (typeof input.notificationId !== "string" || !/^[^\s]{1,200}$/.test(input.notificationId)) throw new NotificationNotFoundException();
    const found = await this.notifications.markRead(userId, input.notificationId, this.now());
    if (found === null) throw new NotificationNotFoundException();
    return { notification: found.toJSON(), unreadCount: await this.notifications.countUnread(userId) };
  }

  async markManyRead(input: { actingUserId: string; notificationIds: string[] }) {
    const userId = this.#user(input?.actingUserId);
    const ids = input.notificationIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK_READ_IDS || !ids.every((id) => typeof id === "string" && /^[^\s]{1,200}$/.test(id))) {
      throw new InvalidNotificationException([`notificationIds must be 1 to ${MAX_BULK_READ_IDS} notification ids`]);
    }
    const marked = await this.notifications.markManyRead(userId, ids, this.now());
    return { marked, unreadCount: await this.notifications.countUnread(userId) };
  }

  async markAllRead(input: { actingUserId: string }) {
    const userId = this.#user(input?.actingUserId);
    const marked = await this.notifications.markAllRead(userId, this.now(), MAX_BULK_READ_IDS);
    return { marked, unreadCount: await this.notifications.countUnread(userId) };
  }

  #user(id: unknown): string {
    if (typeof id !== "string" || id === "") throw new UnauthorizedAccessException();
    return id;
  }
}
