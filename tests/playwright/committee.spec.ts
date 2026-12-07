import { expect, test, type Browser, type Page } from "@playwright/test";
import { ACCOUNTS, PASSWORD, apiAs, signIn } from "./support";

/**
 * Stage 10.3A browser tests: the Evaluation Committee workspace, against the seeded demo database. The tender "Clinic Solar Power Installation"
 * has three weighted criteria, three declared members (committee1-3) and nothing scored. The flow is ONE-SHOT per seeded database: it submits
 * evaluations, so run `npm run demo:reset` before running it again (the first test detects a used database and skips the flow).
 */
const TITLE = "Clinic Solar Power Installation";
const member = async (browser: Browser, email: string): Promise<Page> => {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, email);
  return page;
};
const tenderIdOf = async (page: Page): Promise<string> => {
  const r = await apiAs(page, "GET", "/api/committee/assignments");
  const rows = (r.json.data as { assignments: Array<{ tenderId: string; tender: { title: string } }> }).assignments;
  return rows.find((a) => a.tender.title === TITLE)!.tenderId;
};
const bidIds = async (page: Page, tenderId: string): Promise<string[]> => ((await apiAs(page, "GET", `/api/bids?tenderId=${tenderId}&limit=100`)).json.data as { bids: Array<{ bidId: string; status: string }> }).bids.filter((b) => b.status !== "Withdrawn").map((b) => b.bidId);
const criteriaOf = async (page: Page, tenderId: string) => ((await apiAs(page, "GET", `/api/tenders/${tenderId}/evaluation-setup`)).json.data as { methodology: { criteria: Array<{ criterionId: string; maxScore: number }> } }).methodology.criteria;

/** Scores and submits every bid through the API as the page's user. `first` is the score given for criterion 1 (the others are 8/4). */
async function evaluateAll(page: Page, tenderId: string, first: number) {
  const criteria = await criteriaOf(page, tenderId);
  for (const bidId of await bidIds(page, tenderId)) {
    const created = await apiAs(page, "POST", "/api/evaluations", { bidId });
    expect(created.status).toBe(201);
    const id = (created.json.data as { evaluation: { evaluationId: string } }).evaluation.evaluationId;
    const scores = criteria.map((c, i) => ({ criterionId: c.criterionId, score: i === 0 ? first : Math.min(c.maxScore, i === 1 ? 8 : 4), comment: "browser test", evidenceReference: "Bid section 2" }));
    expect((await apiAs(page, "PATCH" as never, `/api/evaluations/${id}`, { complianceResult: "Compliant", criterionScores: scores })).status).toBe(200);
    expect((await apiAs(page, "POST", `/api/evaluations/${id}/complete`, {})).status).toBe(200);
  }
}

test.describe.configure({ mode: "serial" });

let used = false;

test("My assignments: lists the member's tenders with deadline, declaration and progress, and the filters work", async ({ page }) => {
  await signIn(page, ACCOUNTS.committee1);
  const tenderId = await tenderIdOf(page);
  const progress = (await apiAs(page, "GET", `/api/tenders/${tenderId}/committee-progress`)).json.data as { members: Array<{ completed: number }> };
  used = progress.members.some((m) => m.completed > 0);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My assignments", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/my assignments/i);
  const table = page.getByRole("table", { name: "Assignments" });
  await expect(table.getByRole("row", { name: new RegExp(TITLE) })).toBeVisible();
  await expect(table.getByRole("row", { name: /Rural Road/ })).toBeVisible();
  await expect(table.getByRole("row", { name: new RegExp(TITLE) })).toContainText("No conflict");
  await page.getByRole("button", { name: "Declaration needed" }).click();
  await expect(page.getByText("No assignments match this filter.")).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(table.getByRole("row", { name: new RegExp(TITLE) })).toBeVisible();
});

test("workspace: methodology and criteria are shown, scoring is criterion by criterion with validation, draft save and resume", async ({ page }) => {
  test.skip(used, "the demo database was already used by this spec; run npm run demo:reset");
  await signIn(page, ACCOUNTS.committee1);
  const tenderId = await tenderIdOf(page);
  await page.goto(`/committee/${tenderId}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
  const criteria = page.getByRole("table", { name: "Scoring criteria" });
  await expect(criteria.getByRole("row")).toHaveCount(4); // header + 3
  await expect(criteria).toContainText("Technical approach");
  await expect(page.getByText("opens when every counted member has submitted every bid")).toBeVisible();

  await page.getByRole("button", { name: "Start evaluation" }).first().click();
  const form = page.getByRole("form", { name: "Evaluation workspace" });
  await expect(form.locator("fieldset")).toHaveCount(3);
  const inputs = form.locator('input[id^="cs-"]');
  await inputs.nth(0).fill("11");
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(form.getByText("Enter a score from 0 to 10.")).toBeVisible();
  await inputs.nth(0).fill("8");
  await inputs.nth(1).fill("9");
  await expect(form).toContainText("shown once every criterion is scored");
  await inputs.nth(2).fill("4");
  await expect(form).toContainText("83"); // 50*0.8 + 30*0.9 + 20*(4/5) = 83
  await form.locator('textarea[id^="cc-"]').first().fill("Clear plan");
  await form.locator('input[id^="ce-"]').first().fill("Technical proposal, section 3");
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Continue draft" }).first().click();
  const again = page.getByRole("form", { name: "Evaluation workspace" });
  await expect(again.locator('input[id^="cs-"]').nth(1)).toHaveValue("9");
  await expect(again.locator('input[id^="ce-"]').first()).toHaveValue("Technical proposal, section 3");
});

test("submitting needs every criterion and a compliance result, asks for confirmation, and is final", async ({ page }) => {
  test.skip(used, "the demo database was already used by this spec; run npm run demo:reset");
  await signIn(page, ACCOUNTS.committee1);
  const tenderId = await tenderIdOf(page);
  await page.goto(`/committee/${tenderId}`);
  await page.getByRole("button", { name: "Continue draft" }).first().click();
  const form = page.getByRole("form", { name: "Evaluation workspace" });
  await form.getByRole("button", { name: "Submit evaluation" }).click();
  await expect(form.getByText(/Choose a compliance result|Score every criterion/).first()).toBeVisible();
  await form.getByLabel("Compliance").selectOption("Compliant");
  await form.getByRole("button", { name: "Submit evaluation" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("final");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await form.getByRole("button", { name: "Submit evaluation" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByText("Evaluation submitted.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Bids" })).toContainText("Submitted");
  await page.getByRole("button", { name: "View" }).first().click();
  await expect(page.getByRole("form", { name: "Evaluation workspace" }).locator('input[id^="cs-"]').first()).toBeDisabled();
});

test("independence: another member sees only their own evaluations and no combined ranking before everyone has finished", async ({ browser }) => {
  test.skip(used, "the demo database was already used by this spec; run npm run demo:reset");
  const other = await member(browser, "committee2@demo.test");
  const tenderId = await tenderIdOf(other);
  const own = (await apiAs(other, "GET", `/api/evaluations?tenderId=${tenderId}&limit=100`)).json.data as { evaluations: unknown[] };
  expect(own.evaluations).toHaveLength(0); // committee1's submitted evaluation is not visible
  const results = (await apiAs(other, "GET", `/api/tenders/${tenderId}/evaluation-results`)).json.data as { collectiveReady: boolean; ranking: unknown[] };
  expect(results.collectiveReady).toBe(false);
  expect(results.ranking).toEqual([]);
  expect((await apiAs(other, "GET", `/api/tenders/${tenderId}/collective-evaluation`)).status).toBe(409);
  await other.goto(`/committee/${tenderId}`);
  await expect(other.getByText("opens when every counted member has submitted every bid")).toBeVisible();
});

test("progress is visible to the Administrator and the owning Broker without any score; another broker is refused", async ({ browser }) => {
  test.skip(used, "the demo database was already used by this spec; run npm run demo:reset");
  const member1 = await member(browser, ACCOUNTS.committee1);
  const tenderId = await tenderIdOf(member1);
  for (const email of [ACCOUNTS.admin, ACCOUNTS.broker1]) {
    const p = await member(browser, email);
    const r = await apiAs(p, "GET", `/api/tenders/${tenderId}/committee-progress`);
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.json);
    expect(text).not.toMatch(/"score"|technicalScore|meanTechnical/);
    const data = r.json.data as { members: Array<{ completed: number }>; collectiveReady: boolean };
    expect(data.members.map((m) => m.completed).sort()).toEqual([0, 0, 1]);
    expect(data.collectiveReady).toBe(false);
  }
  const broker2 = await member(browser, ACCOUNTS.broker2);
  expect((await apiAs(broker2, "GET", `/api/tenders/${tenderId}/committee-progress`)).status).toBe(404);
  const supplier = await member(browser, ACCOUNTS.supplier1);
  expect((await apiAs(supplier, "GET", `/api/tenders/${tenderId}/committee-progress`)).status).toBe(403);
});

test("broker criteria editor validates weights; the Administrator sets a member's deadline", async ({ browser }) => {
  const broker = await member(browser, ACCOUNTS.broker1);
  const tenderId = await tenderIdOf(await member(browser, ACCOUNTS.committee1));
  await broker.goto(`/tenders/${tenderId}/evaluation`);
  const form = broker.getByRole("form", { name: "Evaluation methodology" });
  await form.getByRole("button", { name: "Add criterion" }).click();
  await form.locator("#crn-0").fill("Quality");
  await form.locator("#crw-0").fill("60");
  await form.getByRole("button", { name: "Save methodology" }).click();
  await expect(form.getByText(/weights total 60/)).toBeVisible();
  await form.getByRole("button", { name: "Remove criterion 1" }).click();
  await expect(form.locator("#crn-0")).toHaveCount(0);

  const admin = await member(browser, ACCOUNTS.admin);
  await admin.goto(`/tenders/${tenderId}/committee`);
  const first = admin.getByLabel(/^Evaluation deadline for /).first();
  await first.fill("2031-01-15");
  const saved = admin.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/committee/"));
  await admin.getByRole("button", { name: "Set", exact: true }).first().click();
  expect((await saved).status()).toBe(200);
  await admin.reload();
  await expect(admin.getByLabel(/^Evaluation deadline for /).first()).toHaveValue("2031-01-15");
});

test("collective evaluation: opens when everyone has finished, flags the discrepancy, keeps a deliberation log", async ({ browser }) => {
  test.skip(used, "the demo database was already used by this spec; run npm run demo:reset");
  const m2 = await member(browser, "committee2@demo.test");
  const m3 = await member(browser, "committee3@demo.test");
  const tenderId = await tenderIdOf(m2);
  const first = await member(browser, ACCOUNTS.committee1);
  // committee1 submitted only the first bid in the UI test above; finish the others through the API (same rules apply), then the other members
  const done = ((await apiAs(first, "GET", `/api/evaluations?tenderId=${tenderId}&limit=100`)).json.data as { evaluations: Array<{ bidId: string }> }).evaluations.map((e) => e.bidId);
  const criteria = await criteriaOf(first, tenderId);
  for (const bidId of (await bidIds(first, tenderId)).filter((b) => !done.includes(b))) {
    const id = ((await apiAs(first, "POST", "/api/evaluations", { bidId })).json.data as { evaluation: { evaluationId: string } }).evaluation.evaluationId;
    await apiAs(first, "PATCH" as never, `/api/evaluations/${id}`, { complianceResult: "Compliant", criterionScores: criteria.map((c) => ({ criterionId: c.criterionId, score: Math.min(c.maxScore, 8), comment: "", evidenceReference: "" })) });
    expect((await apiAs(first, "POST", `/api/evaluations/${id}/complete`, {})).status).toBe(200);
  }
  await evaluateAll(m2, tenderId, 2); // committee2 scores criterion 1 at 2 of 10 against committee1's 8: a flagged discrepancy
  await evaluateAll(m3, tenderId, 7);

  await first.goto(`/committee/${tenderId}`);
  await expect(first.getByRole("table", { name: /Supplier comparison and ranking/ })).toBeVisible();
  await expect(first.getByText(/score difference.* flagged for discussion/)).toBeVisible();
  await first.getByText(/scores by criterion/).first().click();
  await expect(first.getByText("Review").first()).toBeVisible();

  await first.getByLabel("Note").fill("We discussed why criterion 1 differs; members keep their own scores.");
  await first.getByRole("button", { name: "Add to the log" }).click();
  await expect(first.getByText("Deliberation recorded.")).toBeVisible();
  await expect(first.getByText(/We discussed why criterion 1 differs/)).toBeVisible();
  // not visible to the broker or the Administrator (the committee's private working record)
  const broker = await member(browser, ACCOUNTS.broker1);
  expect((await apiAs(broker, "GET", `/api/tenders/${tenderId}/deliberations`)).status).toBe(403);
  // the ranking is now visible to a member, and nothing in it is an award
  const ranking = (await apiAs(first, "GET", `/api/tenders/${tenderId}/evaluation-results`)).json.data as { collectiveReady: boolean; ranking: unknown[] };
  expect(ranking.collectiveReady).toBe(true);
  expect(ranking.ranking.length).toBeGreaterThan(0);
});

for (const [name, width, height] of [["mobile", 375, 800], ["tablet", 768, 900], ["desktop", 1280, 900]] as const) {
  test(`committee pages fit the ${name} viewport (${width}px) without horizontal scrolling`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await signIn(page, ACCOUNTS.committee1);
    const tenderId = await tenderIdOf(page);
    for (const path of ["/committee", `/committee/${tenderId}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(1);
    }
  });
}
void PASSWORD;
