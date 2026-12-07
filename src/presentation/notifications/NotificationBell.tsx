"use client";

import { useEffect, useState } from "react";
import { loadUnreadCount } from "./notificationsClient";
import { NotificationBellView } from "./NotificationBellView";

/** The bell in the page header: a link to /notifications with the unread count. It hides itself when nobody is signed in. */
export function NotificationBell() {
  const [state, setState] = useState<{ kind: "unknown" } | { kind: "hidden" } | { kind: "shown"; count: number }>({ kind: "unknown" });

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void loadUnreadCount().then((result) => {
        if (!active) return;
        if (result.state === "ok") setState({ kind: "shown", count: result.count });
        else if (result.state === "signedOut") setState({ kind: "hidden" });
        // on an error keep what is shown: a failed refresh must not make the count vanish
      });
    };
    refresh();
    window.addEventListener("focus", refresh); // refreshed when the user returns to the tab; no timers
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, []);

  if (state.kind !== "shown") return null;
  return <NotificationBellView count={state.count} />;
}
