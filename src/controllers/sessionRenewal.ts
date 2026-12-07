import type { SessionAuthenticator } from "./SessionAuthenticator";
import { buildSessionCookie, type SessionCookieSettings } from "./sessionCookie";

/**
 * Stage 20: sliding session. `withSessionRenewal(controller, deps)` returns a wrapper that behaves exactly like the controller and,
 * when an authenticated request earned a renewed session token (SessionAuthenticator.authenticate), adds the new session cookie
 * to that response. Same pattern as withAudit: no use case and no route handler changes.
 *
 *  - A request is renewed only after it authenticated successfully, so an expired, revoked, deactivated or invalid session never is.
 *  - A response that already sets a cookie (login, logout, password change) is left alone: those set the session themselves.
 *  - A 401 response is never given a cookie.
 *  - The cookie keeps the same attributes as at sign-in (HttpOnly, SameSite=Lax, Secure in production); Max-Age is the new idle expiry.
 *  - Renewal never throws and never changes a response body.
 */
export interface SessionRenewalDeps {
  sessions: Pick<SessionAuthenticator, "takeRenewal">;
  cookie: SessionCookieSettings;
  now?: () => Date;
}

export function withSessionRenewal<T extends object>(target: T, deps: SessionRenewalDeps): T {
  const now = deps.now ?? (() => new Date());
  const cache = new Map<PropertyKey, unknown>();
  return new Proxy(target, {
    get(obj, prop) {
      const value = Reflect.get(obj, prop, obj) as unknown;
      if (typeof value !== "function") return value;
      if (!cache.has(prop)) {
        cache.set(prop, async (...args: unknown[]): Promise<unknown> => {
          const result = await (value as (...a: unknown[]) => unknown).apply(obj, args);
          const request = args[0];
          if (!(request instanceof Request) || !(result instanceof Response)) return result;
          try {
            const renewed = deps.sessions.takeRenewal(request);
            if (renewed !== null && result.status !== 401 && !result.headers.has("set-cookie")) {
              result.headers.append("Set-Cookie", buildSessionCookie(deps.cookie, renewed.token, renewed.expiresAt, now()));
            }
          } catch { /* renewal must never change the response */ }
          return result;
        });
      }
      return cache.get(prop);
    },
  });
}
