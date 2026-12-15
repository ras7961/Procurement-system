import { expect, test } from "@playwright/test";
import { ACCOUNTS, apiAs, signIn } from "./support";

/** Stage 16 usability changes, in a real browser against the seeded demo database (synthetic data only). */

test("Awarded notice, side-by-side contract form and PDF download", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await signIn(page, ACCOUNTS.broker1);
  await page.goto("/awards");
  const awards = await apiAs(page, "GET", "/api/awards?status=Approved&limit=50");
  const approved = ((awards.json.data as { awards: Array<{ awardId: string }> }).awards);
  expect(approved.length).toBeGreaterThan(0);
  const awardId = approved[0]!.awardId;

  await page.goto(`/awards/${awardId}`);
  const notice = page.locator('section[aria-label="Awarded"]');
  await expect(notice).toBeVisible({ timeout: 45_000 }); // cold dev-server routes compile on first use
  await expect(notice).toContainText("has been awarded to");
  await expect(notice).toContainText("not by AI");

  // The demo has a contract for this award; its PDF is a real PDF.
  const pdfLink = notice.locator('a:has-text("Download contract (PDF)")');
  if (await pdfLink.count()) {
    const href = (await pdfLink.getAttribute("href"))!;
    const response = await page.request.get(href);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    const body = await response.body();
    expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // Read the text back out of the downloaded file: the embedded fonts must map to real characters.
    const { extractText, getDocumentProxy } = await import("unpdf");
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(body)), { mergePages: true });
    expect(text).toContain("CONTRACT");
    expect(text).toContain("Signatures");
  }

  // Contract form: the award reference sits beside the form, and the form is pre-filled from it.
  await page.goto(`/contracts/new?awardId=${awardId}`);
  const aside = page.locator('aside[aria-label="Award reference"]');
  await expect(aside).toBeVisible();
  await expect(aside).toContainText("Winning supplier");
  await expect(page.locator("#contractTitle")).toHaveValue(/Contract for /);
  await expect(page.locator("#termsAndConditions")).toHaveValue(/Requirements the Supplier must meet/);
  const form = (await page.locator("#contractTitle").boundingBox())!;
  const ref = (await aside.boundingBox())!;
  expect(ref.x).toBeGreaterThan(form.x + form.width - 1); // beside, not below
});

test("a supplier attaches a file while submitting a bid, and it appears on the bid", async ({ browser }) => {
  const title = `Stage16 attach tender ${Date.now()}`;
  const broker = await (await browser.newContext()).newPage();
  await signIn(broker, ACCOUNTS.broker2);
  await broker.goto("/tenders/new");
  await broker.fill("#title", title);
  await broker.fill("#description", "Synthetic tender for the attachment test.");
  await broker.fill("#category", "Goods");
  await broker.fill("#estimatedBudget", "50000");
  await broker.fill("#submissionDeadline", "2031-06-01T10:00");
  await broker.fill("#requirements", "Licence");
  await broker.fill("#evaluationCriteria", "Price");
  await Promise.all([broker.waitForURL(/\/tenders\/[^/]+$/), broker.click("button[type=submit]")]);
  await broker.click('button:has-text("Publish")');
  await broker.click('[role=alertdialog] button:has-text("Publish")');
  await expect(broker.locator('span:has-text("Published")').first()).toBeVisible();
  const tenderUrl = broker.url();

  const supplier = await (await browser.newContext()).newPage();
  await signIn(supplier, ACCOUNTS.supplier2);
  await supplier.goto(tenderUrl);
  await supplier.click("text=Submit a bid");
  await supplier.waitForLoadState("networkidle");
  // The page may still be hydrating (the dev server is slow after heavy use) and would wipe early input, so retry until the values stick.
  await expect(async () => {
    await supplier.fill("#technicalProposal", "We deliver as specified.");
    await supplier.fill("#financialProposal", "45000");
    await supplier.waitForTimeout(1500); // a late hydration would reset the controlled inputs
    await expect(supplier.locator("#financialProposal")).not.toHaveValue("");
    await expect(supplier.locator("#technicalProposal")).toHaveValue("We deliver as specified.");
  }).toPass({ timeout: 20_000 });
  await supplier.setInputFiles("#bidFiles", { name: "price-breakdown.csv", mimeType: "text/csv", buffer: Buffer.from("item,price\ndesk,45000\n") });
  await Promise.all([supplier.waitForURL(/\/bids\/[^/]+$/, { timeout: 30_000 }), supplier.click("button[type=submit]")]);
  await expect(supplier.locator("text=price-breakdown.csv").first()).toBeVisible();
});

test("signing in sends the account owner a daily briefing notification (needs the in-process jobs, interval 5s)", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await (await browser.newContext()).newPage();
  await signIn(page, ACCOUNTS.supplier1);
  await expect.poll(async () => {
    const r = await apiAs(page, "GET", "/api/notifications?limit=50");
    const list = ((r.json.data as { notifications?: Array<{ title: string }> } | undefined)?.notifications ?? []);
    return list.some((n) => n.title === "Daily briefing");
  }, { timeout: 60_000, intervals: [2000] }).toBe(true);
});

test("a published tender closes by itself after its deadline (needs the in-process jobs, interval 5s)", async ({ browser }) => {
  test.setTimeout(240_000);
  const broker = await (await browser.newContext()).newPage();
  await signIn(broker, ACCOUNTS.broker2);
  const deadline = new Date(Date.now() + 75_000);
  const local = new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await broker.goto("/tenders/new");
  await broker.fill("#title", `Stage16 autoclose ${Date.now()}`);
  await broker.fill("#description", "Synthetic tender that should close by itself.");
  await broker.fill("#category", "Goods");
  await broker.fill("#estimatedBudget", "10000");
  await broker.fill("#submissionDeadline", local);
  await broker.fill("#requirements", "Licence");
  await broker.fill("#evaluationCriteria", "Price");
  await Promise.all([broker.waitForURL(/\/tenders\/[^/]+$/), broker.click("button[type=submit]")]);
  await broker.click('button:has-text("Publish")');
  await broker.click('[role=alertdialog] button:has-text("Publish")');
  await expect(broker.locator('span:has-text("Published")').first()).toBeVisible();
  const id = broker.url().split("/").pop()!;
  await expect.poll(async () => {
    const r = await apiAs(broker, "GET", `/api/tenders/${id}`);
    return ((r.json.data as { tender?: { status: string } } | undefined)?.tender?.status);
  }, { timeout: 200_000, intervals: [5000] }).toBe("Closed");
});
