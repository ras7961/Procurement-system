"use client";

import { useCallback, useEffect, useState } from "react";
import { loadNotifications, markAllNotificationsRead, markNotificationRead } from "./notificationsClient";
import { NotificationListView } from "./NotificationListView";
import { withItemRead, type NotificationsScreen } from "./notificationView";

/** The notifications page: list, read/unread, mark as read, mark all as read, "View" link, and loading / empty / error / signed-out states. */
export function NotificationList() {
  const [screen, setScreen] = useState<NotificationsScreen>({ kind: "loading" });
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(() => {
    setScreen({ kind: "loading" });
    void loadNotifications().then(setScreen);
  }, []);
  useEffect(() => {
    let active = true;
    void loadNotifications().then((next) => { if (active) setScreen(next); }); // the initial state is already "loading"
    return () => { active = false; };
  }, []);

  async function markOne(id: string) {
    setActionError(null);
    const result = await markNotificationRead(id);
    if (result.ok) setScreen((s) => withItemRead(s, id, result.unreadCount));
    else setActionError("The notification could not be marked as read. Please try again.");
  }
  async function markAll() {
    setActionError(null);
    const result = await markAllNotificationsRead();
    if (result.ok) load(); // up to 100 are marked per request: reload to show the true state
    else setActionError("Notifications could not be marked as read. Please try again.");
  }
  async function more(cursor: string) {
    const next = await loadNotifications({ cursor });
    setScreen((s) => (s.kind === "list" && next.kind === "list" ? { ...next, items: [...s.items, ...next.items] } : s));
  }

  return (
    <NotificationListView
      screen={screen}
      actionError={actionError}
      onRetry={load}
      onMarkOne={(id) => void markOne(id)}
      onMarkAll={() => void markAll()}
      onLoadMore={(cursor) => void more(cursor)}
    />
  );
}
