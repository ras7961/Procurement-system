"use client";
import { useCallback, useEffect, useState } from "react";
import type { ApiResult } from "./apiClient";

export type ResourceState<T> = { kind: "loading" } | { kind: "signedOut" } | { kind: "forbidden" } | { kind: "error"; message: string } | { kind: "ready"; data: T };

/** Loads one resource, with loading / signed-out / forbidden / error states and a reload for after consequential actions. */
export function useResource<T>(load: () => Promise<ApiResult<T>>, deps: readonly unknown[]): { state: ResourceState<T>; reload: () => void } {
  const [state, setState] = useState<ResourceState<T>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void load().then((r) => {
      if (!active) return;
      if (r.ok) setState({ kind: "ready", data: r.data });
      else if (r.status === 401) setState({ kind: "signedOut" });
      else if (r.status === 403 || r.status === 404) setState({ kind: "forbidden" });
      else setState({ kind: "error", message: r.message });
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, reload };
}
