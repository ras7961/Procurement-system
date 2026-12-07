import { expect, test } from "@playwright/test";
import { ACCOUNTS, PASSWORD, apiAs, signIn } from "./support";

const NEW_PASSWORD = "Browser-New-Passphrase-42";

test.describe("security hardening (Stage 11)", () => {
  test("pages and API answers carry the security headers", async ({ page }) => {
    for (const path of ["/login", "/api/health"]) {
      const r = await page.request.get(path);
      const h = r.headers();
      expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(h["content-security-policy"]).toContain("default-src 'self'");
      expect(h["x-frame-options"]).toBe("DENY");
      expect(h["x-content-type-options"]).toBe("nosniff");
      expect(h["referrer-policy"]).toBeTruthy();
    }
  });

  test("Administrator edits and resets; the user changes the temporary password; lockout shows a clear message", async ({ page }) => {
    const email = `s11-${Date.now()}@demo.test`;
    await signIn(page, ACCOUNTS.admin);
    expect((await apiAs(page, "POST", "/api/users", { fullName: "Browser Tester", email, password: PASSWORD, roleName: "Supplier" })).status).toBe(201);

    // The CSP must not break the page: no violations are reported while the screen works.
    const violations: string[] = [];
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) violations.push(m.text()); });

    await page.goto("/users");
    await page.fill("#usearch", email);
    const row = page.locator("tbody tr", { hasText: email });
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: "Edit" }).click();
    await page.fill("#efn", "Browser Tester Renamed");
    await page.click("form[aria-label='Edit account'] button[type=submit]");
    await expect(page.locator("tbody tr", { hasText: "Browser Tester Renamed" })).toHaveCount(1);

    await page.locator("tbody tr", { hasText: email }).getByRole("button", { name: "Reset password" }).click();
    await page.getByRole("button", { name: "Reset password" }).last().click();
    const panel = page.getByRole("region", { name: "Temporary password" });
    await expect(panel).toBeVisible();
    const temporary = (await panel.locator("code").textContent())!.trim();
    expect(temporary.length).toBeGreaterThanOrEqual(12);

    // The user signs in with the temporary password and is sent to change it.
    await page.context().clearCookies();
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", temporary);
    await Promise.all([page.waitForURL(/\/account\/password/), page.click("button[type=submit]")]);
    await page.fill("#cpcur", temporary);
    await page.fill("#cpnew", NEW_PASSWORD);
    await page.fill("#cpcon", NEW_PASSWORD);
    await Promise.all([page.waitForURL(/\/dashboard/), page.click("form[aria-label='Change password'] button[type=submit]")]);

    // Wrong passwords lock the sign-in with a readable message.
    await page.context().clearCookies();
    for (let i = 0; i < 5; i += 1) {
      await page.goto("/login");
      await page.fill("#email", email);
      await page.fill("#password", "definitely wrong");
      await page.click("button[type=submit]");
      await expect(page.locator("[role=alert]").first()).toBeVisible();
    }
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", NEW_PASSWORD);
    await page.click("button[type=submit]");
    await expect(page.locator("[role=alert]").first()).toContainText(/too many|try again|later/i);
    expect(violations).toEqual([]);
  });
});
