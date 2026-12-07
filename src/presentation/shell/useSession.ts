"use client";
import { useEffect, useState } from "react";
import { api } from "./apiClient";

export interface Me { userId: string; fullName: string; roleName: string }
/** Who the cookie belongs to, for choosing which controls to SHOW. It is never an authorization decision: the API checks every call. */
export function useSession(): Me | null | undefined {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void api<{ user: Me }>("GET", "/api/auth/me").then((r) => { if (active) setMe(r.ok ? r.data.user : null); });
    return () => { active = false; };
  }, []);
  return me;
}
