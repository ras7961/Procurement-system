/**
 * Stage 7 presentation logic for notifications, kept free of React so it can be tested directly: how the unread badge reads, where a
 * notification leads, and how a response from the API becomes a screen state. Nothing here reads a database or decides who may see what:
 * the API does that, and a notification never grants access to the record it points at.
 */
export interface NotificationItem {
  notificationId: string;
  type: string;
  relatedEntityType: "tender" | "bid" | "evaluation_report" | "award" | "reevaluation" | "contract" | "milestone" | "user";
  relatedEntityId: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  readAt: string | null;
}

export type NotificationsScreen =
  | { kind: "loading" }
  | { kind: "signedOut" }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "list"; items: NotificationItem[]; nextCursor: string | null; unreadCount: number };

/** "" for none, the number up to 99, "99+" beyond. */
export function formatUnreadBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "";
  return count > 99 ? "99+" : String(Math.trunc(count));
}

/**
 * Where "View" leads. The application has no pages for these records yet, so a notification links to the record's own API resource, which
 * applies that record's authorization: someone not allowed to read it sees "not found", whatever the notification said.
 */
export function notificationHref(item: Pick<NotificationItem, "relatedEntityType" | "relatedEntityId">): string | null {
  const id = encodeURIComponent(item.relatedEntityId);
  switch (item.relatedEntityType) {
    case "tender": return `/api/tenders/${id}`;
    case "bid": return `/api/bids/${id}`;
    case "award": return `/api/awards/${id}`;
    case "contract": return `/api/contracts/${id}`;
    default: return null;
  }
}

interface Envelope { success?: boolean; data?: unknown; error?: { code?: string; message?: string } }

/** Turns an API response into a screen state. A 401 means "not signed in" (the bell then hides itself); other failures show a generic message. */
export function screenFromResponse(status: number, body: unknown): NotificationsScreen {
  if (status === 401) return { kind: "signedOut" };
  const envelope = (typeof body === "object" && body !== null ? body : {}) as Envelope;
  if (status !== 200 || envelope.success !== true || typeof envelope.data !== "object" || envelope.data === null) return { kind: "error", message: "Notifications could not be loaded. Please try again." };
  const data = envelope.data as { notifications?: unknown; nextCursor?: unknown; unreadCount?: unknown };
  if (!Array.isArray(data.notifications)) return { kind: "error", message: "Notifications could not be loaded. Please try again." };
  const items = data.notifications as NotificationItem[];
  if (items.length === 0) return { kind: "empty" };
  return { kind: "list", items, nextCursor: typeof data.nextCursor === "string" ? data.nextCursor : null, unreadCount: typeof data.unreadCount === "number" ? data.unreadCount : items.filter((n) => !n.read).length };
}

/** Marks one item read in a list, without touching the others. */
export function withItemRead(screen: NotificationsScreen, notificationId: string, unreadCount: number): NotificationsScreen {
  if (screen.kind !== "list") return screen;
  return { ...screen, unreadCount, items: screen.items.map((n) => (n.notificationId === notificationId ? { ...n, read: true } : n)) };
}
export function withAllRead(screen: NotificationsScreen, unreadCount: number): NotificationsScreen {
  if (screen.kind !== "list") return screen;
  return { ...screen, unreadCount, items: screen.items.map((n) => ({ ...n, read: true })) };
}
