import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, buildSecurityHeaders } from "@/infrastructure/configuration/securityHeaders";
import { changePasswordProblems } from "@/presentation/auth/authRules";
import { canEditProfile, canResetPassword, profileChanges, profileProblems } from "@/presentation/users/userView";

describe("security headers (item 3)", () => {
  const header = (production: boolean, key: string) => buildSecurityHeaders(production).find((h) => h.key === key)?.value;
  it("production CSP: same-origin only, no eval, no plugins, no framing, no base/form hijacking, upgrade-insecure-requests", () => {
    const csp = buildContentSecurityPolicy(true);
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/ws:|wss:|https?:\/\/(?!$)/);
    for (const d of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "upgrade-insecure-requests"]) expect(csp).toContain(d);
    expect(csp).toMatch(/script-src 'self' 'unsafe-inline'(;|$)/);
  });
  it("development CSP additionally allows hot reload (eval + websockets) but nothing external", () => {
    const csp = buildContentSecurityPolicy(false);
    expect(csp).toContain("'unsafe-eval'"); expect(csp).toContain("ws:");
    expect(csp).not.toContain("upgrade-insecure-requests");
    expect(csp).not.toMatch(/https?:\/\//);
  });
  it("sends the standard hardening headers; HSTS only in production", () => {
    for (const production of [true, false]) {
      expect(header(production, "X-Content-Type-Options")).toBe("nosniff");
      expect(header(production, "X-Frame-Options")).toBe("DENY");
      expect(header(production, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(header(production, "Permissions-Policy")).toContain("camera=()");
      expect(header(production, "Cross-Origin-Opener-Policy")).toBe("same-origin");
    }
    expect(header(true, "Strict-Transport-Security")).toMatch(/max-age=\d+/);
    expect(header(false, "Strict-Transport-Security")).toBeUndefined();
  });
});

describe("change-password form checks", () => {
  const ok = { current: "old password", next: "new password 1", confirm: "new password 1" };
  it("accepts a valid form", () => expect(changePasswordProblems(ok)).toEqual({}));
  it("flags empty current, short/long/same new, and a mismatching confirmation", () => {
    expect(changePasswordProblems({ ...ok, current: "" }).current).toBeDefined();
    expect(changePasswordProblems({ ...ok, next: "short", confirm: "short" }).next).toBeDefined();
    expect(changePasswordProblems({ ...ok, next: "x".repeat(129), confirm: "x".repeat(129) }).next).toBeDefined();
    expect(changePasswordProblems({ current: "same password", next: "same password", confirm: "same password" }).next).toBeDefined();
    expect(changePasswordProblems({ ...ok, confirm: "different" }).confirm).toBeDefined();
  });
});

describe("administrator screen helpers", () => {
  it("edit allowed for everyone but ANOTHER administrator; reset follows the status-change rule", () => {
    expect(canEditProfile({ roleName: "Supplier" }, "me", "u1")).toBe(true);
    expect(canEditProfile({ roleName: "Administrator" }, "me", "me")).toBe(true);
    expect(canEditProfile({ roleName: "Administrator" }, "me", "other")).toBe(false);
    expect(canResetPassword({ roleName: "Supplier" }, "me", "u1")).toBe(true);
    expect(canResetPassword({ roleName: "Supplier" }, "me", "me")).toBe(false);
    expect(canResetPassword({ roleName: "Administrator" }, "me", "other")).toBe(false);
  });
  it("validates the profile form and sends only what changed", () => {
    expect(profileProblems({ fullName: "Pat", email: "pat@example.com" })).toEqual({});
    expect(profileProblems({ fullName: " ", email: "nope" })).toEqual({ fullName: expect.any(String), email: expect.any(String) });
    expect(profileProblems({ fullName: "x".repeat(101), email: "a@b.co" }).fullName).toBeDefined();
    const original = { fullName: "Pat", email: "pat@example.com" };
    expect(profileChanges(original, { fullName: " Pat ", email: "PAT@example.com" })).toBeNull();
    expect(profileChanges(original, { fullName: "Pat B", email: "pat@example.com" })).toEqual({ fullName: "Pat B" });
    expect(profileChanges(original, { fullName: "Pat", email: "new@example.com" })).toEqual({ email: "new@example.com" });
  });
});

