import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NotificationBellView } from "@/presentation/notifications/NotificationBellView";
import { NotificationListView, type NotificationListViewProps } from "@/presentation/notifications/NotificationListView";
import { loadNotifications, loadUnreadCount, markAllNotificationsRead, markNotificationRead, type FetchLike } from "@/presentation/notifications/notificationsClient";
import { formatUnreadBadge, notificationHref, screenFromResponse, splitByRead, type NotificationItem } from "@/presentation/notifications/notificationView";

// UI tests WITHOUT a browser: the components are pure functions of their state and are rendered to static HTML; the client and view logic are
// driven with a fake fetch. There is no DOM, so click behaviour is covered by the handlers' logic (below), not by simulated clicks.
const item = (over: Partial<NotificationItem> = {}): NotificationItem => ({ notificationId: "n1", type: "bid.submitted", relatedEntityType: "bid", relatedEntityId: "b1", title: "Bid submitted", message: "A bid was submitted on one of your tenders.", createdAt: "2026-01-01T00:00:00.000Z", read: false, readAt: null, ...over });
const noop = () => undefined;
const view = (screen: NotificationListViewProps["screen"]) => renderToStaticMarkup(createElement(NotificationListView, { screen, onRetry: noop, onLoadMore: noop }));
const respond = (status: number, body: unknown): FetchLike => async () => new Response(JSON.stringify(body), { status });

describe("unread badge", () => {
  it("is empty for none, exact up to 99, '99+' beyond, and never NaN", () => {
    expect([0, -3, NaN, Infinity].map(formatUnreadBadge)).toEqual(["", "", "", ""]);
    expect([1, 99, 100, 5000].map(formatUnreadBadge)).toEqual(["1", "99", "99+", "99+"]);
  });
  it("the bell shows the count and an accessible label, or no badge at zero", () => {
    const some = renderToStaticMarkup(createElement(NotificationBellView, { count: 3 }));
    expect(some).toContain("Notifications, 3 unread");
    expect(some).toContain(">3<");
    const none = renderToStaticMarkup(createElement(NotificationBellView, { count: 0 }));
    expect(none).toContain('aria-label="Notifications"');
    expect(none).not.toMatch(/>\d/);
    expect(renderToStaticMarkup(createElement(NotificationBellView, { count: 250 }))).toContain(">99+<");
  });
});

describe("navigation", () => {
  it("leads to the record's own (authorized) page, with the id encoded; unknown kinds have no link", () => {
    expect(notificationHref({ relatedEntityType: "tender", relatedEntityId: "t 1/../x" })).toBe("/tenders/t%201%2F..%2Fx");
    expect(notificationHref({ relatedEntityType: "award", relatedEntityId: "a1" })).toBe("/awards/a1");
    expect(notificationHref({ relatedEntityType: "contract", relatedEntityId: "c1" })).toBe("/contracts/c1");
    expect(notificationHref({ relatedEntityType: "bid", relatedEntityId: "b1" })).toBe("/bids/b1");
    expect(notificationHref({ relatedEntityType: "evaluation_report", relatedEntityId: "r1" })).toBeNull();
    // A rejected bidder cannot read the award, so they are sent to their own bids list.
    expect(notificationHref({ relatedEntityType: "award", relatedEntityId: "a1", type: "award.not_selected" })).toBe("/bids");
  });
});

describe("screen states", () => {
  it("loading, signed out, error (with retry), empty", () => {
    expect(view({ kind: "loading" })).toContain("Loading notifications");
    expect(view({ kind: "signedOut" })).toContain("sign in");
    const error = view({ kind: "error", message: "Notifications could not be loaded. Please try again." });
    expect(error).toContain('role="alert"');
    expect(error).toContain("Retry");
    expect(view({ kind: "empty" })).toContain("You have no notifications.");
  });
  it("shows unread items first, separates them from read items with the red mark, and offers no manual marking", () => {
    const html = view({ kind: "list", unreadCount: 1, nextCursor: "abc", items: [item({ notificationId: "seen", read: true, title: "Read one" }), item({ notificationId: "new", title: "New one" })] });
    expect(html).not.toContain("Mark as read");
    expect(html).not.toContain("Mark all as read");
    expect(html).toContain('aria-label="unread"');
    expect(html).toContain('href="/bids/b1"');
    expect(html).toContain("Load more");
    expect(html).toContain("2px solid var(--danger)");
    expect(html.indexOf("New one")).toBeLessThan(html.indexOf("Read one"));
    // Only one group (all read): no separator, and no load-more without a cursor.
    const allRead = view({ kind: "list", unreadCount: 0, nextCursor: null, items: [item({ read: true })] });
    expect(allRead).not.toContain("2px solid var(--danger)");
    expect(allRead).not.toContain("Load more");
  });
  it("renders text as text: markup in a title is escaped, never executed", () => {
    const html = view({ kind: "list", unreadCount: 1, nextCursor: null, items: [item({ title: "<img src=x onerror=alert(1)>" })] });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
  it("shows no restricted data: only the title, the fixed message and the time", () => {
    const html = view({ kind: "list", unreadCount: 1, nextCursor: null, items: [item()] });
    expect(html).not.toMatch(/recipient|eventId|score|price/i);
  });
});

describe("response handling", () => {
  it("maps API responses to screens: 401 signed out, other failures a generic error, empty and list", () => {
    expect(screenFromResponse(401, {})).toEqual({ kind: "signedOut" });
    for (const [status, body] of [[500, { success: false }], [200, null], [200, { success: true, data: {} }], [200, "x"]] as const) {
      expect(screenFromResponse(status, body)).toMatchObject({ kind: "error", message: expect.not.stringMatching(/stack|exception|mongo/i) });
    }
    expect(screenFromResponse(200, { success: true, data: { notifications: [], nextCursor: null, unreadCount: 0 } })).toEqual({ kind: "empty" });
    expect(screenFromResponse(200, { success: true, data: { notifications: [item()], nextCursor: "c", unreadCount: 4 } })).toMatchObject({ kind: "list", nextCursor: "c", unreadCount: 4 });
  });
  it("splits a loaded list into unread-first groups while keeping each group's order", () => {
    const items = [item({ notificationId: "a" }), item({ notificationId: "b", read: true }), item({ notificationId: "c" })];
    const { unread, read } = splitByRead(items);
    expect(unread.map((n) => n.notificationId)).toEqual(["a", "c"]);
    expect(read.map((n) => n.notificationId)).toEqual(["b"]);
  });
});

describe("client over a fake fetch", () => {
  it("unread count: ok, signed out, error (including a network failure)", async () => {
    expect(await loadUnreadCount(respond(200, { success: true, data: { unreadCount: 7 } }))).toEqual({ state: "ok", count: 7 });
    expect(await loadUnreadCount(respond(401, { success: false }))).toEqual({ state: "signedOut" });
    expect(await loadUnreadCount(respond(500, { success: false }))).toEqual({ state: "error" });
    expect(await loadUnreadCount(async () => { throw new Error("offline"); })).toEqual({ state: "error" });
    expect(await loadUnreadCount(respond(200, { success: true, data: { unreadCount: "7" } }))).toEqual({ state: "error" });
  });
  it("loading sends only paging/filter params, never a user id, and a network failure becomes an error state", async () => {
    const seen: string[] = [];
    const fetcher: FetchLike = async (url) => { seen.push(url); return new Response(JSON.stringify({ success: true, data: { notifications: [], nextCursor: null, unreadCount: 0 } }), { status: 200 }); };
    expect(await loadNotifications({ cursor: "c1", unreadOnly: true }, fetcher)).toEqual({ kind: "empty" });
    expect(seen[0]).toBe("/api/notifications?limit=20&cursor=c1&unread=true");
    expect(await loadNotifications({}, async () => { throw new Error("offline"); })).toMatchObject({ kind: "error" });
  });
  it("mark read / all: POST to the fixed endpoints; failures are reported, not thrown", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: FetchLike = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ success: true, data: { unreadCount: 2 } }), { status: 200 }); };
    expect(await markNotificationRead("a/b", fetcher)).toEqual({ ok: true, unreadCount: 2 });
    expect(await markAllNotificationsRead(fetcher)).toEqual({ ok: true, unreadCount: 2 });
    expect(calls[0]!.url).toBe("/api/notifications/a%2Fb/read");
    expect(calls[1]!.url).toBe("/api/notifications/read");
    expect(JSON.parse(calls[1]!.init!.body as string)).toEqual({ all: true });
    expect(calls.every((c) => c.init?.method === "POST" && c.init?.credentials === "same-origin")).toBe(true);
    expect(await markNotificationRead("x", respond(404, { success: false }))).toEqual({ ok: false });
    expect(await markAllNotificationsRead(async () => { throw new Error("offline"); })).toEqual({ ok: false });
  });
});
