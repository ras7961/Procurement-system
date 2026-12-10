"use client";

import { useEffect, useRef, useState } from "react";
import { loadUnreadCount } from "./notificationsClient";
import { NotificationBellView } from "./NotificationBellView";

const NOTIFIED_KEY = "procurement.notificationSoundCount";

function playNotificationSound() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
    osc.onended = () => { void ctx.close(); };
  } catch {
    // sound is best-effort
  }
}

/** The bell in the page header: a link to /notifications with the unread count. It hides itself when nobody is signed in. */
export function NotificationBell() {
  const [state, setState] = useState<{ kind: "unknown" } | { kind: "hidden" } | { kind: "shown"; count: number }>({ kind: "unknown" });
  const announced = useRef(false);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void loadUnreadCount().then((result) => {
        if (!active) return;
        if (result.state === "ok") {
          setState({ kind: "shown", count: result.count });
          if (!announced.current) {
            announced.current = true;
            const previous = Number(window.sessionStorage.getItem(NOTIFIED_KEY) ?? "0");
            if (result.count > 0 && result.count !== previous) {
              window.sessionStorage.setItem(NOTIFIED_KEY, String(result.count));
              playNotificationSound();
            } else {
              window.sessionStorage.setItem(NOTIFIED_KEY, String(result.count));
            }
          }
        } else if (result.state === "signedOut") {
          setState({ kind: "hidden" });
          window.sessionStorage.removeItem(NOTIFIED_KEY);
        }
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
