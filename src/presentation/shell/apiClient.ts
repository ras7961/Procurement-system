/**
 * The one browser-side API helper for Stage 10 screens. It only calls the existing /api routes with the session cookie; it never names a user, role
 * or scope, never stores data, and turns every failure into a plain result (no exception, no raw server text beyond the API's own safe message).
 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type ApiResult<T> = { ok: true; data: T; message: string } | { ok: false; status: number; code: string; message: string };

const FRIENDLY: Record<number, string> = { 401: "Your session has ended. Please sign in again.", 403: "You are not allowed to do this.", 404: "Not found.", 409: "That conflicts with the current state. Reload and try again.", 413: "That is too large.", 429: "Too many requests. Please wait a moment." };

export async function api<T = unknown>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown, fetcher: FetchLike = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetcher(path, { method, credentials: "same-origin", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    let json: { success?: boolean; data?: T; message?: string; error?: { code?: string; message?: string } } | null = null;
    try { json = await response.json(); } catch { json = null; }
    if (response.ok && json?.success === true) return { ok: true, data: json.data as T, message: json.message ?? "" };
    const safe = typeof json?.error?.message === "string" && response.status < 500 ? json.error.message : (FRIENDLY[response.status] ?? "Something went wrong. Please try again.");
    return { ok: false, status: response.status, code: json?.error?.code ?? "ERROR", message: safe };
  } catch {
    return { ok: false, status: 0, code: "NETWORK", message: "The server could not be reached. Check your connection and try again." };
  }
}

export const qs = (params: Record<string, string | number | boolean | readonly string[] | undefined | null>): string => {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const item of v) out.append(k, String(item));
    else out.set(k, String(v));
  }
  const s = out.toString();
  return s === "" ? "" : `?${s}`;
};
