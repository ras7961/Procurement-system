import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as listUsersRoute } from "@/app/api/users/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { POST as passwordRoute } from "@/app/api/auth/password/route";
import { PATCH as statusRoute } from "@/app/api/users/[id]/status/route";
import { JwtTokenService, SESSION_RENEW_INTERVAL_SECONDS } from "@/services/JwtTokenService";
import { InMemoryRevokedTokenRepository } from "../support/InMemoryRevokedTokenRepository";
import { createSecurityWorld, GOOD_PASSWORD, type SecurityWorld } from "../support/inMemorySecurityWorld";

/**
 * Stage 20: sliding session. IN-MEMORY tests (NOT MongoDB, NOT a browser): the real routes, controllers (wrapped by withSessionRenewal,
 * as in the container), JWT service and use cases, driven by one controllable clock, so the 1-hour idle limit and the 8-hour absolute
 * limit are proved without waiting.
 */
const HOUR = 3600;
const MINUTE = 60;
let w: SecurityWorld;
beforeEach(async () => { w = await createSecurityWorld(); });
afterEach(() => w.dispose());

const me = (cookie: string | null) => w.call(meRoute, cookie, "GET", "/api/auth/me");
const logout = (cookie: string | null) => w.call(logoutRoute, cookie, "POST", "/api/auth/logout");
const changePassword = (cookie: string | null, body: unknown) => w.call(passwordRoute, cookie, "POST", "/api/auth/password", {}, body);
const maxAgeOf = (setCookie: string | null) => Number(/Max-Age=(\d+)/.exec(setCookie ?? "")?.[1]);

/** Signs in and returns the session cookie ("procurement_session=<token>") and the account. */
async function signedIn(role: Parameters<SecurityWorld["addUser"]>[0] = "Supplier") {
  const user = await w.addUser(role);
  const session = await w.signIn(user.email);
  expect(session.status).toBe(200);
  return { user, cookie: session.cookie };
}

describe("idle timeout: 1 hour", () => {
  it("signs in with a 1-hour session cookie (HttpOnly, SameSite=Lax, Secure)", async () => {
    const user = await w.addUser("Supplier");
    const session = await w.signIn(user.email);
    const setCookie = session.headers.get("set-cookie");
    expect(maxAgeOf(setCookie)).toBe(HOUR);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");
  });

  it("accepts the session up to the idle limit and rejects it after one hour without activity", async () => {
    const { cookie } = await signedIn();
    w.advance(HOUR - 1);
    expect((await me(cookie)).status).toBe(200);
    // The request above renewed the session, so use a second, never-used login for the strict idle check:
    const other = await signedIn();
    w.advance(HOUR + 1);
    const expired = await me(other.cookie);
    expect(expired.status).toBe(401);
    expect(expired.json.error?.code).toBe("AUTHENTICATION_REQUIRED");
    expect(expired.headers.get("set-cookie")).toBeNull(); // an expired session is never renewed
  });
});

describe("renewal by activity", () => {
  it("renews an active session: a request after 30 minutes returns a fresh cookie with a new 1-hour expiry", async () => {
    const { cookie } = await signedIn();
    w.advance(30 * MINUTE);
    const active = await me(cookie);
    expect(active.status).toBe(200);
    const setCookie = active.headers.get("set-cookie");
    expect(setCookie).not.toBeNull();
    expect(maxAgeOf(setCookie)).toBe(HOUR);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");
    expect(active.cookie).not.toBe(cookie);
  });

  it("keeps a continuously active user signed in past the original expiry, using the renewed cookie", async () => {
    const { cookie: first } = await signedIn();
    let cookie = first;
    for (let step = 0; step < 6; step += 1) { // 6 x 30 minutes = 3 hours
      w.advance(30 * MINUTE);
      const result = await me(cookie);
      expect(result.status).toBe(200);
      if (result.headers.get("set-cookie")) cookie = result.cookie;
    }
    expect((await me(cookie)).status).toBe(200);
    // The ORIGINAL cookie is long past its own expiry:
    expect((await me(first)).status).toBe(401);
  });

  it("does not re-sign on every request: nothing is renewed again within the renewal interval", async () => {
    const { cookie } = await signedIn();
    w.advance(SESSION_RENEW_INTERVAL_SECONDS - 1);
    expect((await me(cookie)).headers.get("set-cookie")).toBeNull();
    w.advance(2);
    expect((await me(cookie)).headers.get("set-cookie")).not.toBeNull();
  });

  it("does not issue a cookie on an unauthenticated or forged request", async () => {
    const none = await me(null);
    expect(none.status).toBe(401);
    expect(none.headers.get("set-cookie")).toBeNull();
    const forged = await me("procurement_session=not-a-real-token");
    expect(forged.status).toBe(401);
    expect(forged.headers.get("set-cookie")).toBeNull();
  });
});

describe("absolute lifetime: 8 hours", () => {
  it("never extends past 8 hours from sign-in, however active the user is", async () => {
    const { cookie: first } = await signedIn();
    let cookie = first;
    let lastStatus = 200;
    let elapsed = 0;
    while (elapsed < 8 * HOUR - 10 * MINUTE) { // active every 30 minutes up to 7h50m
      w.advance(30 * MINUTE); elapsed += 30 * MINUTE;
      const result = await me(cookie);
      lastStatus = result.status;
      if (elapsed <= 8 * HOUR - 30 * MINUTE) expect(result.status).toBe(200);
      if (result.headers.get("set-cookie")) cookie = result.cookie;
    }
    expect(lastStatus === 200 || lastStatus === 401).toBe(true);
    w.advance(8 * HOUR - elapsed + 1); // now just past 8 hours from sign-in
    const past = await me(cookie);
    expect(past.status).toBe(401);
    expect(past.headers.get("set-cookie")).toBeNull();
  });

  it("caps a renewed cookie at the absolute end, and stops renewing when nothing is left to extend", async () => {
    const { cookie: first } = await signedIn();
    let cookie = first;
    for (let i = 0; i < 15; i += 1) { w.advance(30 * MINUTE); const r = await me(cookie); expect(r.status).toBe(200); if (r.headers.get("set-cookie")) cookie = r.cookie; } // 7h30m, still active
    w.advance(20 * MINUTE); // 7h50m: only 10 minutes of absolute lifetime remain
    const near = await me(cookie);
    expect(near.status).toBe(200);
    const nearCookie = near.headers.get("set-cookie");
    if (nearCookie) expect(maxAgeOf(nearCookie)).toBeLessThanOrEqual(10 * MINUTE);
    w.advance(11 * MINUTE); // 8h01m
    expect((await me(near.headers.get("set-cookie") ? near.cookie : cookie)).status).toBe(401);
  });

  it("rejects a token whose own expiry is later than the absolute limit (a tampered or misconfigured token)", async () => {
    const service = new JwtTokenService(() => ({ ...w.settings, accessTokenTtlSeconds: HOUR, sessionMaxLifetimeSeconds: 2 * HOUR }), new InMemoryRevokedTokenRepository(), { now: () => w.clock.now });
    const user = await w.addUser("Supplier");
    const issued = await service.issue({ userId: user.userId, roleId: "r" });
    w.advance(2 * HOUR + 1);
    expect(await service.verify(issued.token)).toBeNull();
  });
});

describe("invalidation", () => {
  it("logout ends the session: the old cookie and a renewed cookie of the same session are both refused", async () => {
    const { cookie } = await signedIn();
    w.advance(5 * MINUTE);
    const renewed = await me(cookie);
    expect(renewed.status).toBe(200);
    const renewedCookie = renewed.cookie;
    const out = await logout(renewedCookie);
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await me(cookie)).status).toBe(401);
    expect((await me(renewedCookie)).status).toBe(401);
  });

  it("a logout racing a renewal cannot bring the session back", async () => {
    const { cookie } = await signedIn();
    w.advance(5 * MINUTE);
    const [renewal, out] = await Promise.all([me(cookie), logout(cookie)]);
    expect(out.status).toBe(200);
    // Whatever order they ran in, the cookie a renewal handed out is useless after the logout:
    if (renewal.headers.get("set-cookie")) expect((await me(renewal.cookie)).status).toBe(401);
    expect((await me(cookie)).status).toBe(401);
  });

  it("a password change ends every older session, including ones that were renewed, and starts a fresh one", async () => {
    const { user, cookie: a } = await signedIn();
    const b = await w.signIn(user.email); // a second browser
    w.advance(10 * MINUTE);
    const renewedB = await me(b.cookie);
    expect(renewedB.status).toBe(200);
    const changed = await changePassword(a, { currentPassword: GOOD_PASSWORD, newPassword: "a brand new passphrase" });
    expect(changed.status).toBe(200);
    expect(maxAgeOf(changed.headers.get("set-cookie"))).toBe(HOUR);
    expect((await me(b.cookie)).status).toBe(401);
    if (renewedB.headers.get("set-cookie")) expect((await me(renewedB.cookie)).status).toBe(401);
    expect((await me(a)).status).toBe(401);
    expect((await me(changed.cookie)).status).toBe(200);
  });

  it("a request that was already in flight cannot carry an old session across a password change", async () => {
    const { user, cookie } = await signedIn();
    const other = await w.signIn(user.email);
    w.advance(5 * MINUTE);
    const [renewal, changed] = await Promise.all([me(other.cookie), changePassword(cookie, { currentPassword: GOOD_PASSWORD, newPassword: "a brand new passphrase" })]);
    expect(changed.status).toBe(200);
    if (renewal.headers.get("set-cookie")) expect((await me(renewal.cookie)).status).toBe(401);
    expect((await me(other.cookie)).status).toBe(401);
  });

  it("deactivating the account ends its sessions at once and they are never renewed", async () => {
    const admin = await signedIn("Administrator");
    const target = await signedIn("Supplier");
    w.advance(10 * MINUTE);
    const off = await w.call(statusRoute, admin.cookie, "PATCH", `/api/users/${target.user.userId}/status`, { id: target.user.userId }, { status: "Inactive" });
    expect(off.status).toBe(200);
    const after = await me(target.cookie);
    expect(after.status).toBe(403);
    expect(after.json.error?.code).toBe("ACCOUNT_INACTIVE");
    expect(after.headers.get("set-cookie")).toBeNull();
    expect((await w.signIn(target.user.email)).status).not.toBe(200);
  });
});

describe("concurrent authenticated requests", () => {
  it("many requests at once on one session all succeed, each cookie is valid, and the absolute limit is unchanged", async () => {
    const { cookie } = await signedIn();
    w.advance(20 * MINUTE);
    const results = await Promise.all(Array.from({ length: 20 }, () => me(cookie)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    const cookies = results.filter((r) => r.headers.get("set-cookie")).map((r) => r.cookie);
    expect(cookies.length).toBeGreaterThan(0);
    for (const renewed of cookies) expect((await me(renewed)).status).toBe(200);
    // None of them can outlive 8 hours from the ORIGINAL sign-in:
    w.advance(8 * HOUR - 20 * MINUTE + 1);
    for (const renewed of cookies) expect((await me(renewed)).status).toBe(401);
  });

  it("the revocation store being down fails closed: nothing is authenticated or renewed", async () => {
    const { cookie } = await signedIn();
    w.advance(5 * MINUTE);
    w.revoked.failWith = new Error("revocation store down");
    const result = await me(cookie);
    expect(result.status).toBeGreaterThanOrEqual(500);
    expect(result.headers.get("set-cookie")).toBeNull();
  });
});

describe("unauthorised access and role rules are unchanged", () => {
  it("an API call without a session is 401 and gets no cookie", async () => {
    const result = await w.call(listUsersRoute, null, "GET", "/api/users");
    expect(result.status).toBe(401);
    expect(result.headers.get("set-cookie")).toBeNull();
  });

  it("a signed-in Supplier is still refused administrator routes (403), and the refusal is not an extra permission", async () => {
    const { cookie } = await signedIn("Supplier");
    w.advance(10 * MINUTE);
    const refused = await w.call(listUsersRoute, cookie, "GET", "/api/users");
    expect(refused.status).toBe(403);
  });

  it("an Administrator keeps administrator access across a renewal", async () => {
    const admin = await signedIn("Administrator");
    w.advance(10 * MINUTE);
    const first = await w.call(listUsersRoute, admin.cookie, "GET", "/api/users");
    expect(first.status).toBe(200);
    expect(first.headers.get("set-cookie")).not.toBeNull();
    expect((await w.call(listUsersRoute, first.cookie, "GET", "/api/users")).status).toBe(200);
  });
});
