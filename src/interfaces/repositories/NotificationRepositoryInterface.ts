import type { Notification } from "@/entities/Notification";

export interface NotificationPageQuery {
  unreadOnly?: boolean;
  /** 1..100 */
  limit: number;
  /** Opaque cursor from the previous page's `nextCursor`. */
  cursor?: string;
}
export interface NotificationPage { items: Notification[]; nextCursor: string | null; }

/**
 * Stage 7. Every read and write is scoped by the recipient user id: there is no method that touches another user's notification.
 * A notification that does not exist and one that belongs to someone else are indistinguishable (both are "not found" / false).
 */
export interface NotificationRepositoryInterface {
  /** Idempotent: a notification for an (eventId, recipient) pair that already exists is skipped. Returns how many were newly created. */
  createMany(notifications: Notification[]): Promise<number>;
  findPageForUser(userId: string, query: NotificationPageQuery): Promise<NotificationPage>;
  countUnread(userId: string): Promise<number>;
  /** Marks one of the user's notifications read (conditional, idempotent). Returns the notification, or null when it is not the user's / does not exist. */
  markRead(userId: string, notificationId: string, now: Date): Promise<Notification | null>;
  /** Marks several of the user's notifications read. Returns how many were NEWLY marked (ids that are not the user's are ignored). */
  markManyRead(userId: string, notificationIds: string[], now: Date): Promise<number>;
  /** Marks every unread notification of the user read, up to `limit`. Returns how many were newly marked. */
  markAllRead(userId: string, now: Date, limit: number): Promise<number>;
  findByEvent(eventId: string): Promise<Notification[]>;
  /** Retention: deletes notifications that were READ before `before` (unread ones are never deleted). Returns how many were deleted. */
  deleteReadBefore(before: Date, limit: number): Promise<number>;
}
