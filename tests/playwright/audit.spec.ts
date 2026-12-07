import { expect, test } from "@playwright/test";
import { ACCOUNTS, apiAs, signIn } from "./support";

test.describe("audit log (Stage 13)", () => {
  test("sign-in is recorded and the Administrator can see and filter it", async ({ page }) => {
    await signIn(page, ACCOUNTS.broker1); // a successful login produces an auth.login event for this user
    await page.context().clearCookies();
    await signIn(page, ACCOUNTS.admin);
    await page.goto("/audit");
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Audit events" })).toBeVisible();
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await page.fill("#aaction", "auth.login");
    await page.selectOption("#aout", "Success");
    await page.click("button[type=submit]:has-text('Apply filters')");
    await expect(page.locator("tbody tr").first().locator("code")).toHaveText("auth.login");
    // the list refreshes asynchronously: wait until it contains only the filtered action
    await expect.poll(async () => (await page.locator("tbody tr code").allTextContents()).every((r) => r === "auth.login")).toBe(true);
    await expect(page.locator("text=/\\d+ events? found/")).toBeVisible();
  });

  test("a refused action is recorded as Denied, with the actor", async ({ page }) => {
    await signIn(page, ACCOUNTS.supplier1);
    expect((await apiAs(page, "POST", "/api/tenders", { title: "x" })).status).toBe(403);
    await page.context().clearCookies();
    await signIn(page, ACCOUNTS.admin);
    const res = await apiAs(page, "GET", "/api/audit-events?action=tender.create&outcome=Denied&limit=5");
    expect(res.status).toBe(200);
    const events = (res.json.data as { events: Array<{ actorRole: string; entityId: string | null }> }).events;
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]?.actorRole).toBe("Supplier");
  });

  test("only the Administrator may read it", async ({ page }) => {
    await signIn(page, ACCOUNTS.broker1);
    expect((await apiAs(page, "GET", "/api/audit-events")).status).toBe(403);
    await page.goto("/audit");
    await expect(page.locator("text=Administrators only").first()).toBeVisible();
    await page.context().clearCookies();
    expect((await apiAs(page, "GET", "/api/audit-events")).status).toBe(401);
  });
});
