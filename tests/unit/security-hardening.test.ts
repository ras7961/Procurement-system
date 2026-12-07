import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { POST as passwordRoute } from "@/app/api/auth/password/route";
import { PATCH as profileRoute } from "@/app/api/users/[id]/route";
import { POST as resetRoute } from "@/app/api/users/[id]/password-reset/route";
import { PATCH as statusRoute } from "@/app/api/users/[id]/status/route";
import { LOGIN_ATTEMPT_POLICY } from "@/usecases/authentication/LoginUseCase";
import { FIXED_TEMP_PASSWORD, GOOD_PASSWORD, createSecurityWorld, type SecurityWorld } from "../support/inMemorySecurityWorld";

// IN-MEMORY world (no MongoDB): real routes/controllers/guard/JWT/use cases, injected in-memory credential + attempt stores, one controllable clock.
let w: SecurityWorld;
beforeEach(async () => { w = await createSecurityWorld(); });
afterEach(() => w.dispose());

const NEW_PASSWORD = "a brand new passphrase";
const me = (cookie: string | null) => w.call(meRoute, cookie, "GET", "/api/auth/me");
const changePassword = (cookie: string | null, body: unknown) => w.call(passwordRoute, cookie, "POST", "/api/auth/password", {}, body);
const reset = (cookie: string | null, id: string) => w.call(resetRoute, cookie, "POST", `/api/users/${id}/password-reset`, { id });
const edit = (cookie: string | null, id: string, body: unknown) => w.call(profileRoute, cookie, "PATCH", `/api/users/${id}`, { id }, body);
const fail = async (email: string, times: number) => { for (let i = 0; i < times; i += 1) await w.signIn(email, "wrong password"); };

describe("login lockout (item 2)", () => {
  it("locks after 5 wrong passwords: 429 + Retry-After, even for the correct password, with the SAME answer for an unknown email", async () => {
    const u = await w.addUser("Supplier");
    for (let i = 0; i < LOGIN_ATTEMPT_POLICY.maxFailures - 1; i += 1) expect((await w.signIn(u.email, "wrong password")).status).toBe(401);
    const fifth = await w.signIn(u.email, "wrong password");
    expect(fifth.status).toBe(401); // the 5th wrong answer is still a normal failure; the NEXT attempt is locked
    const locked = await w.signIn(u.email, GOOD_PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.json.error?.code).toBe("TOO_MANY_LOGIN_ATTEMPTS");
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(locked.headers.get("retry-after"))).toBeLessThanOrEqual(15 * 60);
    expect(locked.cookie).toBe("");

    await fail("nobody@example.com", 5);
    const unknown = await w.signIn("nobody@example.com", "whatever");
    expect(unknown.status).toBe(429);
    expect(unknown.json.error?.code).toBe(locked.json.error?.code);
    expect(unknown.json.error?.message).toBe(locked.json.error?.message);
  });
  it("is per email, case-insensitive, and does not lock other accounts", async () => {
    const a = await w.addUser("Supplier"); const b = await w.addUser("Supplier");
    await fail(a.email.toUpperCase(), 5);
    expect((await w.signIn(a.email, GOOD_PASSWORD)).status).toBe(429);
    expect((await w.signIn(b.email, GOOD_PASSWORD)).status).toBe(200);
  });
  it("unlocks after the lock time, and a successful sign-in clears earlier failures", async () => {
    const u = await w.addUser("Supplier");
    await fail(u.email, 5);
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(429);
    w.advance(LOGIN_ATTEMPT_POLICY.lockMs / 1000 + 1);
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(200);
    await fail(u.email, 4);
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(200); // success resets the count...
    await fail(u.email, 4);
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(200); // ...so 4 + 4 failures never lock
  });
  it("failures older than the window do not add up", async () => {
    const u = await w.addUser("Supplier");
    await fail(u.email, 4);
    w.advance(LOGIN_ATTEMPT_POLICY.windowMs / 1000 + 1);
    await fail(u.email, 4);
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(200);
  });
  it("never reveals the password, the hash or storage details in the error", async () => {
    const u = await w.addUser("Supplier");
    await fail(u.email, 5);
    const locked = await w.signIn(u.email, "SecretGuess-123");
    expect(JSON.stringify(locked.json)).not.toMatch(/SecretGuess|argon|hash|mongo/i);
  });
});

describe("change own password (item 1)", () => {
  it("requires a session, the right current password, a valid and different new password; nothing changes on refusal", async () => {
    const u = await w.addUser("Supplier");
    const s = await w.signIn(u.email);
    expect((await changePassword(null, { currentPassword: GOOD_PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(401);
    const wrong = await changePassword(s.cookie, { currentPassword: "not my password", newPassword: NEW_PASSWORD });
    expect(wrong.status).toBe(400); expect(wrong.json.error?.code).toBe("CURRENT_PASSWORD_INCORRECT");
    const short = await changePassword(s.cookie, { currentPassword: GOOD_PASSWORD, newPassword: "short" });
    expect(short.status).toBe(400); expect(["INVALID_NEW_PASSWORD", "INVALID_REQUEST"]).toContain(short.json.error?.code);
    const same = await changePassword(s.cookie, { currentPassword: GOOD_PASSWORD, newPassword: GOOD_PASSWORD });
    expect(same.status).toBe(400); expect(same.json.error?.code).toBe("INVALID_NEW_PASSWORD");
    for (const body of [{}, { currentPassword: GOOD_PASSWORD }, { currentPassword: GOOD_PASSWORD, newPassword: NEW_PASSWORD, userId: "x" }, { currentPassword: 1, newPassword: NEW_PASSWORD }]) {
      expect((await changePassword(s.cookie, body)).status).toBeGreaterThanOrEqual(400);
    }
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(200);
  });
  it("sets a fresh session, the new password works, the old one does not, and other sessions end", async () => {
    const u = await w.addUser("Supplier");
    const first = await w.signIn(u.email);
    const other = await w.signIn(u.email);
    w.advance(5);
    const changed = await changePassword(first.cookie, { currentPassword: GOOD_PASSWORD, newPassword: NEW_PASSWORD });
    expect(changed.status).toBe(200);
    expect(changed.cookie).toMatch(/=./);
    expect(JSON.stringify(changed.json)).not.toMatch(/passwordHash|argon/i);
    expect((await me(changed.cookie)).status).toBe(200);
    expect((await me(first.cookie)).status).toBe(401);
    expect((await me(other.cookie)).status).toBe(401);
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(401);
    expect((await w.signIn(u.email, NEW_PASSWORD)).status).toBe(200);
  });
  it("a wrong current password counts toward the lockout (a stolen session cannot guess the password)", async () => {
    const u = await w.addUser("Supplier");
    const s = await w.signIn(u.email);
    for (let i = 0; i < 5; i += 1) await changePassword(s.cookie, { currentPassword: `guess ${i}`, newPassword: NEW_PASSWORD });
    const locked = await changePassword(s.cookie, { currentPassword: GOOD_PASSWORD, newPassword: NEW_PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.json.error?.code).toBe("TOO_MANY_LOGIN_ATTEMPTS");
    expect((await w.users.findByEmail(u.email))!.passwordHash).toBe(await w.passwords.hash(GOOD_PASSWORD));
  });
  it("a cross-site origin cannot change the password", async () => {
    const u = await w.addUser("Supplier");
    const s = await w.signIn(u.email);
    const response = await passwordRoute(new Request("https://procurement.example.org/api/auth/password", { method: "POST", headers: { Origin: "https://evil.example", Cookie: s.cookie, "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword: GOOD_PASSWORD, newPassword: NEW_PASSWORD }) }));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect((await w.signIn(u.email, GOOD_PASSWORD)).status).toBe(200);
  });
});

describe("administrator password reset (item 1)", () => {
  it("only an Administrator; returns a one-time temporary password; the user must change it before anything else", async () => {
    const admin = await w.addUser("Administrator"); const target = await w.addUser("Supplier");
    const a = await w.signIn(admin.email);
    const t = await w.signIn(target.email);
    for (const role of ["Procurement Broker", "Supplier", "Evaluation Committee"] as const) {
      const other = await w.addUser(role);
      expect((await reset((await w.signIn(other.email)).cookie, target.userId)).status).toBe(403);
    }
    expect((await reset(null, target.userId)).status).toBe(401);
    w.advance(5);
    const r = await reset(a.cookie, target.userId);
    expect(r.status).toBe(200);
    expect(r.json.data).toMatchObject({ userId: target.userId, temporaryPassword: FIXED_TEMP_PASSWORD });
    expect(r.headers.get("cache-control")).toMatch(/no-store/);
    expect((await me(t.cookie)).status).toBe(401); // the user's old session ended
    expect((await w.signIn(target.email, GOOD_PASSWORD)).status).toBe(401); // old password gone
    const temp = await w.signIn(target.email, FIXED_TEMP_PASSWORD);
    expect(temp.status).toBe(200);
    const mine = await me(temp.cookie);
    expect(mine.status).toBe(200);
    expect(mine.json.data).toMatchObject({ user: { mustChangePassword: true } });
    // everything else is blocked until the password is changed
    const blocked = await w.call(statusRoute, temp.cookie, "PATCH", `/api/users/${target.userId}/status`, { id: target.userId }, { status: "Active" });
    expect(blocked.status).toBe(403);
    expect(blocked.json.error?.code).toBe("PASSWORD_CHANGE_REQUIRED");
    w.advance(5);
    const done = await changePassword(temp.cookie, { currentPassword: FIXED_TEMP_PASSWORD, newPassword: NEW_PASSWORD });
    expect(done.status).toBe(200);
    expect((await me(done.cookie)).json.data?.user).not.toHaveProperty("mustChangePassword");
    expect((await w.signIn(target.email, NEW_PASSWORD)).status).toBe(200);
  });
  it("clears a sign-in lockout, and refuses self, another Administrator and unknown users", async () => {
    const admin = await w.addUser("Administrator"); const other = await w.addUser("Administrator"); const target = await w.addUser("Supplier");
    const a = await w.signIn(admin.email);
    await fail(target.email, 5);
    expect((await w.signIn(target.email, GOOD_PASSWORD)).status).toBe(429);
    expect((await reset(a.cookie, target.userId)).status).toBe(200);
    expect((await w.signIn(target.email, FIXED_TEMP_PASSWORD)).status).toBe(200);
    expect((await reset(a.cookie, admin.userId)).status).toBe(403);
    expect((await reset(a.cookie, other.userId)).status).toBe(403);
    expect((await reset(a.cookie, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect(w.generated).toHaveLength(1);
  });
  it("the temporary password is stored only as a hash", async () => {
    const admin = await w.addUser("Administrator"); const target = await w.addUser("Supplier");
    await reset((await w.signIn(admin.email)).cookie, target.userId);
    expect((await w.users.findById(target.userId))!.passwordHash).not.toContain(FIXED_TEMP_PASSWORD);
  });
});

describe("administrator edits name / e-mail (item 7)", () => {
  it("only an Administrator; validates; changes only those fields; duplicates are refused; the new e-mail signs in", async () => {
    const admin = await w.addUser("Administrator"); const target = await w.addUser("Supplier", "pat@example.com"); await w.addUser("Supplier", "taken@example.com");
    const a = await w.signIn(admin.email);
    expect((await edit(null, target.userId, { fullName: "X" })).status).toBe(401);
    expect((await edit((await w.signIn((await w.addUser("Procurement Broker")).email)).cookie, target.userId, { fullName: "X" })).status).toBe(403);
    for (const bad of [{}, { fullName: "" }, { fullName: "x".repeat(101) }, { email: "not-an-email" }, { roleName: "Administrator" }, { status: "Active" }, { fullName: "Ok", passwordHash: "x" }]) {
      expect((await edit(a.cookie, target.userId, bad)).status).toBe(400);
    }
    expect((await edit(a.cookie, target.userId, { email: "TAKEN@example.com" })).status).toBe(409);
    const ok = await edit(a.cookie, target.userId, { fullName: "Pat Corrected", email: "Pat.New@Example.com" });
    expect(ok.status).toBe(200);
    const stored = (await w.users.findById(target.userId))!;
    expect(stored.fullName).toBe("Pat Corrected"); expect(stored.email).toBe("pat.new@example.com"); expect(stored.status).toBe("Active");
    expect(JSON.stringify(ok.json)).not.toMatch(/passwordHash|argon/i);
    expect((await w.signIn("pat.new@example.com")).status).toBe(200);
    expect((await edit(a.cookie, "00000000-0000-4000-8000-000000000000", { fullName: "Z" })).status).toBe(404);
  });
  it("an Administrator can correct their own profile but not another Administrator's", async () => {
    const admin = await w.addUser("Administrator"); const other = await w.addUser("Administrator");
    const a = await w.signIn(admin.email);
    expect((await edit(a.cookie, admin.userId, { fullName: "Me Corrected" })).status).toBe(200);
    expect((await edit(a.cookie, other.userId, { fullName: "Nope" })).status).toBe(403);
    expect((await w.users.findById(other.userId))!.fullName).toBe("Test User");
  });
});
