import { screenFromResponse, type NotificationsScreen } from "./notificationView";

/** Thin browser client over the notification API. The user is identified by the session cookie only; nothing here names a recipient. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Fired in the page after notifications are marked read, so the header bell can refresh its badge immediately. */
export const NOTIFICATIONS_READ_EVENT = "procurement:notifications-read";

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return null; }
}

export async function loadUnreadCount(fetcher: FetchLike = fetch): Promise<{ state: "ok"; count: number } | { state: "signedOut" } | { state: "error" }> {
  try {
    const response = await fetcher("/api/notifications/unread-count", { credentials: "same-origin" });
    if (response.status === 401) return { state: "signedOut" };
    const body = (await readJson(response)) as { success?: boolean; data?: { unreadCount?: unknown } } | null;
    return response.status === 200 && body?.success === true && typeof body.data?.unreadCount === "number" ? { state: "ok", count: body.data.unreadCount } : { state: "error" };
  } catch {
    return { state: "error" };
  }
}

export async function loadNotifications(options: { cursor?: string; unreadOnly?: boolean } = {}, fetcher: FetchLike = fetch): Promise<NotificationsScreen> {
  const params = new URLSearchParams({ limit: "20" });
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.unreadOnly) params.set("unread", "true");
  try {
    const response = await fetcher(`/api/notifications?${params.toString()}`, { credentials: "same-origin" });
    return screenFromResponse(response.status, await readJson(response));
  } catch {
    return { kind: "error", message: "Notifications could not be loaded. Please try again." };
  }
}

async function post(path: string, body: unknown, fetcher: FetchLike): Promise<{ ok: true; unreadCount: number } | { ok: false }> {
  try {
    const response = await fetcher(path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = (await readJson(response)) as { success?: boolean; data?: { unreadCount?: unknown } } | null;
    return response.status === 200 && json?.success === true && typeof json.data?.unreadCount === "number" ? { ok: true, unreadCount: json.data.unreadCount } : { ok: false };
  } catch {
    return { ok: false };
  }
}
export const markNotificationRead = (id: string, fetcher: FetchLike = fetch) => post(`/api/notifications/${encodeURIComponent(id)}/read`, {}, fetcher);
export const markAllNotificationsRead = (fetcher: FetchLike = fetch) => post("/api/notifications/read", { all: true }, fetcher);
