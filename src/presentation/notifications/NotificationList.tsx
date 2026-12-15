"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadNotifications, markAllNotificationsRead, NOTIFICATIONS_READ_EVENT } from "./notificationsClient";
import { NotificationListView } from "./NotificationListView";
import type { NotificationsScreen } from "./notificationView";

/** The API marks at most 100 per call, so a very large backlog is cleared in a few bounded passes. */
const MAX_MARK_PASSES = 10;

/** Marks the signed-in user's notifications read in the background and tells the header bell to clear its badge. */
async function clearUnread(): Promise<void> {
  let previous = Number.POSITIVE_INFINITY;
  for (let pass = 0; pass < MAX_MARK_PASSES; pass += 1) {
    const result = await markAllNotificationsRead();
    if (!result.ok) return;
    window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
    if (result.unreadCount <= 0 || result.unreadCount >= previous) return;
    previous = result.unreadCount;
  }
}

/** The notifications page: the list and its loading / empty / error / signed-out states. Opening the page marks everything read. */
export function NotificationList() {
  const [screen, setScreen] = useState<NotificationsScreen>({ kind: "loading" });
  const autoMarked = useRef(false);

  const apply = useCallback((next: NotificationsScreen) => {
    setScreen(next);
    // The visual "new" grouping is based on the read state loaded here; clearing happens once, in the background.
    if (autoMarked.current || next.kind !== "list" || next.unreadCount <= 0) return;
    autoMarked.current = true;
    void clearUnread();
  }, []);

  const load = useCallback(() => {
    setScreen({ kind: "loading" });
    void loadNotifications().then(apply);
  }, [apply]);
  useEffect(() => {
    let active = true;
    void loadNotifications().then((next) => { if (active) apply(next); }); // the initial state is already "loading"
    return () => { active = false; };
  }, [apply]);

  async function more(cursor: string) {
    const next = await loadNotifications({ cursor });
    setScreen((s) => (s.kind === "list" && next.kind === "list" ? { ...next, items: [...s.items, ...next.items] } : s));
  }

  return (
    <NotificationListView
      screen={screen}
      onRetry={load}
      onLoadMore={(cursor) => void more(cursor)}
    />
  );
}
