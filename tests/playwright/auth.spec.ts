import { expect, test } from "@playwright/test";
import { ACCOUNTS, PASSWORD, signIn } from "./support";

test.describe("sign in", () => {
  for (const [name, email] of Object.entries(ACCOUNTS)) {
    test(`${name} signs in and reaches the dashboard`, async ({ page }) => {
      await signIn(page, email);
      await page.goto("/dashboard");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.click('button:has-text("Sign out")');
      await page.waitForURL(/\/login/);
    });
  }

  for (const email of ["supplier6@demo.test", "supplier7@demo.test", "committee5@demo.test"]) {
    test(`${email} (Pending, Suspended or Inactive) cannot sign in`, async ({ page }) => {
      await page.goto("/login");
      await page.fill("#email", email);
      await page.fill("#password", PASSWORD);
      await page.click("button[type=submit]");
      await expect(page.locator("[role=alert]").first()).toBeVisible();
      await expect(page).toHaveURL(/\/login/);
    });
  }

  test("a wrong password shows one generic error", async ({ page }) => {
    await page.goto("/login");
    await page.fill("#email", ACCOUNTS.admin);
    await page.fill("#password", "Wrong-Password-0000");
    await page.click("button[type=submit]");
    await expect(page.locator("[role=alert]").first()).toBeVisible();
  });

  test("signed-out visitors are asked to sign in", async ({ page }) => {
    await page.goto("/tenders");
    await expect(page.locator("text=sign in").first()).toBeVisible();
  });
});
