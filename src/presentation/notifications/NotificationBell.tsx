"use client";

import { useEffect, useState } from "react";
import { loadUnreadCount, NOTIFICATIONS_READ_EVENT } from "./notificationsClient";
import { playNotificationSound, unlockNotificationSound } from "./notificationSound";
import { NotificationBellView } from "./NotificationBellView";

const NOTIFIED_KEY = "procurement.notificationSoundCount";
/** How often a visible tab checks for new notifications so the chime can play while the user stays on a page. */
const POLL_INTERVAL_MS = 60_000;

/** The bell in the page header: a link to /notifications with the unread count. It hides itself when nobody is signed in. */
export function NotificationBell() {
  const [state, setState] = useState<{ kind: "unknown" } | { kind: "hidden" } | { kind: "shown"; count: number }>({ kind: "unknown" });

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void loadUnreadCount().then((result) => {
        if (!active) return;
        if (result.state === "ok") {
          setState({ kind: "shown", count: result.count });
          const previous = Number(window.sessionStorage.getItem(NOTIFIED_KEY) ?? "0");
          if (Number.isFinite(previous) && result.count > previous) playNotificationSound();
          window.sessionStorage.setItem(NOTIFIED_KEY, String(result.count));
        } else if (result.state === "signedOut") {
          setState({ kind: "hidden" });
          window.sessionStorage.removeItem(NOTIFIED_KEY);
        }
        // on an error keep what is shown: a failed refresh must not make the count vanish
      });
    };
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") refresh(); }, POLL_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, refresh);
    window.addEventListener("pointerdown", unlockNotificationSound, { once: true });
    window.addEventListener("keydown", unlockNotificationSound, { once: true });
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, refresh);
      window.removeEventListener("pointerdown", unlockNotificationSound);
      window.removeEventListener("keydown", unlockNotificationSound);
    };
  }, []);

  if (state.kind !== "shown") return null;
  return <NotificationBellView count={state.count} />;
}
