"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { NotificationBell } from "@/presentation/notifications/NotificationBell";
import { clearAllChats } from "@/presentation/assistant/chatStorage";
import { api } from "./apiClient";
import { AppHeaderView, type Session } from "./AppHeaderView";

/** Header container: asks the server who the cookie belongs to (/api/auth/me) and signs out through /api/auth/logout. */
export function AppHeader() {
  const [session, setSession] = useState<Session>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const pathname = usePathname();
  useEffect(() => {
    let active = true;
    void api<{ user: { fullName: string; roleName: string; mustChangePassword?: boolean } }>("GET", "/api/auth/me").then((r) => {
      if (!active) return;
      if (r.ok && r.data.user.mustChangePassword && window.location.pathname !== "/account/password") { window.location.replace("/account/password"); return; } // temporary password: change it first
      setSession(r.ok ? { kind: "signedIn", fullName: r.data.user.fullName, roleName: r.data.user.roleName, mustChangePassword: r.data.user.mustChangePassword } : { kind: "signedOut" });
    });
    return () => { active = false; };
  }, []);
  const logout = () => { setBusy(true); void api("POST", "/api/auth/logout", {}).then(() => { clearAllChats(); window.location.replace("/login"); }); };
  return <AppHeaderView session={session} busy={busy} onLogout={logout} bell={<NotificationBell />} pathname={pathname ?? undefined} />;
}
