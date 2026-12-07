import { expect, test } from "@playwright/test";
import { ACCOUNTS, signIn } from "./support";

/** A broker publishes a brand-new tender and a supplier bids on it. Unique title per run, so the test can be repeated on the same demo database. */
test("broker creates and publishes a tender, supplier submits a bid", async ({ browser }) => {
  const title = `Browser test tender ${Date.now()}`;

  const brokerPage = await (await browser.newContext()).newPage();
  await signIn(brokerPage, ACCOUNTS.broker2);
  await brokerPage.goto("/tenders/new");
  await brokerPage.click("button[type=submit]");
  expect(await brokerPage.locator("[role=alert]").count()).toBeGreaterThanOrEqual(3); // empty form is refused with field errors
  await brokerPage.fill("#title", title);
  await brokerPage.fill("#description", "Synthetic tender created by the browser test.");
  await brokerPage.fill("#category", "Goods");
  await brokerPage.fill("#estimatedBudget", "120000");
  await brokerPage.fill("#submissionDeadline", "2031-06-01T10:00");
  await brokerPage.fill("#requirements", "Licence\nReferences");
  await brokerPage.fill("#evaluationCriteria", "Price\nExperience");
  await Promise.all([brokerPage.waitForURL(/\/tenders\/[^/]+$/), brokerPage.click("button[type=submit]")]);
  await expect(brokerPage.locator("text=Draft").first()).toBeVisible();
  await brokerPage.click('button:has-text("Publish")');
  await brokerPage.click('[role=alertdialog] button:has-text("Publish")');
  await expect(brokerPage.locator('span:has-text("Published")').first()).toBeVisible();
  const tenderUrl = brokerPage.url();

  const supplierPage = await (await browser.newContext()).newPage();
  await signIn(supplierPage, ACCOUNTS.supplier2);
  await supplierPage.goto(tenderUrl);
  await expect(supplierPage.locator(`text=${title}`).first()).toBeVisible();
  await supplierPage.click("text=Submit a bid");
  await supplierPage.waitForLoadState("networkidle");
  // The page may still be hydrating (the dev server is slow after heavy use) and would wipe early input, so retry until the values stick.
  await expect(async () => {
    await supplierPage.fill("#technicalProposal", "We will deliver as specified, with a two-year warranty.");
    await supplierPage.fill("#financialProposal", "110000");
    await supplierPage.waitForTimeout(1500); // a late hydration would reset the controlled inputs
    await expect(supplierPage.locator("#financialProposal")).not.toHaveValue("");
    await expect(supplierPage.locator("#technicalProposal")).toHaveValue("We will deliver as specified, with a two-year warranty.");
  }).toPass({ timeout: 20_000 });
  await Promise.all([supplierPage.waitForURL(/\/bids\/[^/]+$/), supplierPage.click("button[type=submit]")]);
  await expect(supplierPage.locator("text=Bid documents").first()).toBeVisible();

  await supplierPage.goto("/bids");
  await expect(supplierPage.getByRole("table", { name: "My bids" }).getByRole("cell", { name: "Submitted", exact: true }).first()).toBeVisible();
});
