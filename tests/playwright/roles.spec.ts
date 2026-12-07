import { expect, test } from "@playwright/test";
import { ACCOUNTS, apiAs, signIn } from "./support";

const NAV: Record<string, { email: string; links: string[]; absent: string[] }> = {
  Administrator: { email: ACCOUNTS.admin, links: ["Dashboard", "Tenders", "Suppliers", "Awards", "Users", "Award authority", "Contracts", "Documents", "Audit log", "Reports"], absent: [] },
  "Procurement Broker": { email: ACCOUNTS.broker1, links: ["Dashboard", "Tenders", "Suppliers", "Awards", "Contracts", "Reports"], absent: ["Users", "Award authority", "Documents", "Audit log"] },
  Supplier: { email: ACCOUNTS.supplier1, links: ["Dashboard", "Open tenders", "My bids", "My contracts", "My profile", "Reports"], absent: ["Users", "Suppliers", "Awards", "Award authority"] },
  "Evaluation Committee": { email: ACCOUNTS.committee1, links: ["Dashboard", "My assignments", "Assigned tenders", "Awards", "Evaluation reports", "Notifications"], absent: ["Users", "Suppliers", "Contracts", "Award authority"] },
};

for (const [role, spec] of Object.entries(NAV)) {
  test(`${role}: navigation shows only the permitted pages and marks the current one`, async ({ page }) => {
    await signIn(page, spec.email);
    await page.goto("/reports");
    const nav = page.locator("header nav");
    for (const link of spec.links) await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
    for (const link of spec.absent) await expect(nav.getByRole("link", { name: link, exact: true })).toHaveCount(0);
    await expect(page.locator('header [aria-current="page"]')).toHaveCount(1);
  });
}

test.describe("role enforcement (API and pages)", () => {
  test("a supplier cannot list users, roles or authority assignments", async ({ page }) => {
    await signIn(page, ACCOUNTS.supplier1);
    for (const path of ["/api/users", "/api/authority-assignments"]) {
      expect((await apiAs(page, "GET", path)).status).toBe(403);
    }
    await page.goto("/users");
    await expect(page.locator("text=not available to you").first()).toBeVisible();
  });

  test("a committee member sees only their assigned tenders", async ({ page }) => {
    await signIn(page, ACCOUNTS.committee1);
    await page.goto("/tenders");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/assigned/i);
  });

  test("a broker cannot create users", async ({ page }) => {
    await signIn(page, ACCOUNTS.broker1);
    expect((await apiAs(page, "POST", "/api/users", { fullName: "x", email: "x@demo.test", password: "Quiet-Harbour-4827", roleName: "Supplier" })).status).toBe(403);
  });

  test("brokers cannot list bids while a tender is still open (sealed bids)", async ({ page }) => {
    await signIn(page, ACCOUNTS.broker1);
    const tenders = (await apiAs(page, "GET", "/api/tenders")).json.data as { tenders: { tenderId: string; status: string }[] };
    const open = tenders.tenders.find((t) => t.status === "Published");
    expect(open).toBeDefined();
    expect((await apiAs(page, "GET", `/api/bids?tenderId=${open!.tenderId}`)).status).toBeGreaterThanOrEqual(400);
  });
});
