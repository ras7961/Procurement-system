import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, PASSWORD, signIn } from "./support";

/**
 * Stage 25: browser checks that the earlier specs did not cover: keyboard use, sign-out and session loss, the registration form,
 * empty / error / forbidden states, the chat assistant (automated; it was a manual script in Stage 23) and the narrow-screen
 * layout of the forms and the assistant. Runs against the seeded demo database. The chat test is skipped when the demo app
 * has no AI server (health says so); it uses whatever model is configured, so it asserts behaviour, never answer quality.
 */

async function aiAvailable(page: Page): Promise<boolean> {
  const r = await page.request.get("/api/health");
  const j = (await r.json().catch(() => ({}))) as { checks?: { ai?: { status?: string } } };
  return j.checks?.ai?.status === "available";
}

test.describe("keyboard and session (Stage 25)", () => {
  test("the sign-in form works from the keyboard alone: labelled fields, Tab order, Enter submits", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Email")).toBeVisible();
    await page.getByLabel("Email").focus();
    await page.keyboard.type(ACCOUNTS.supplier1);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Password")).toBeFocused();
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => !u.pathname.startsWith("/login"));
    await expect(page.locator("header")).toContainText("Sign out");
  });

  test("a focused button and link show a visible focus indicator (computed outline or box-shadow)", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    const style = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const s = getComputedStyle(el);
      return { tag: el.tagName, outline: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0, shadow: s.boxShadow !== "none" };
    });
    expect(style.tag).toBe("BUTTON");
    expect(style.outline || style.shadow).toBe(true);
  });

  test("an invalid sign-in is announced to assistive technology (role=alert) and keeps the user on the form", async ({ page }) => {
    await page.goto("/login");
    await page.fill("#email", ACCOUNTS.supplier1);
    await page.fill("#password", "Wrong-Password-0000");
    await page.click("button[type=submit]");
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("sign out ends the session: protected pages and the API then refuse, and Back does not reveal data", async ({ page }) => {
    await signIn(page, ACCOUNTS.supplier2);
    await page.goto("/bids");
    await expect(page.getByRole("table", { name: "My bids" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(/\/login|\/$/);
    expect((await page.request.get("/api/my-bids")).status()).toBe(401);
    await page.goto("/bids");
    await expect(page.getByText("Sign in", { exact: false }).first()).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("table", { name: "My bids" })).toHaveCount(0);
  });

  test("losing the session in the middle of work sends the user to sign in rather than showing a broken page", async ({ page, context }) => {
    await signIn(page, ACCOUNTS.supplier1);
    await page.goto("/bids");
    await expect(page.getByRole("table", { name: "My bids" })).toBeVisible();
    await context.clearCookies();
    await page.goto("/bids");
    await expect(page.getByText("Sign in", { exact: false }).first()).toBeVisible();
    await expect(page.getByText(/Internal|stack|undefined|TypeError/i)).toHaveCount(0);
  });

  test("a confirmation dialog traps focus and Escape closes it without acting", async ({ page }) => {
    await signIn(page, ACCOUNTS.broker2);
    const created = await page.request.post("/api/tenders", {
      headers: { origin: "http://localhost:3100" },
      data: { title: `Stage25 dialog tender ${Date.now()}`, description: "Synthetic tender for a dialog check.", category: "Goods", estimatedBudget: 1000, submissionDeadline: "2031-06-01T10:00:00.000Z", requirements: ["Licence"], evaluationCriteria: ["Price"] },
    });
    const id = ((await created.json()) as { data: { tender: { tenderId: string } } }).data.tender.tenderId;
    await page.goto(`/tenders/${id}`);
    await page.getByRole("button", { name: /^Publish/ }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => !!document.activeElement?.closest("[role=alertdialog]")), "focus moves into the dialog").toBe(true);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest("[role=alertdialog]")), `focus stays inside after Tab ${i + 1}`).toBe(true);
    }
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[role=alertdialog]"))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Publish/ })).toBeFocused();
    const after = await page.request.get(`/api/tenders/${id}`);
    expect(JSON.stringify(await after.json())).toContain('"status":"Draft"');
  });
});

test.describe("registration, forbidden and empty states (Stage 25)", () => {
  test("registration validates on the client, then creates a Pending account that cannot sign in", async ({ page }) => {
    const email = `stage25.${Date.now()}@demo.test`;
    await page.goto("/register");
    await page.getByRole("button", { name: "Register" }).click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await page.fill("#fullName", "Stage Twentyfive");
    await page.fill("#email", email);
    await page.fill("#password", "Quiet-Harbour-4827");
    await page.fill("#confirm", "Different-Harbour-0000");
    await page.getByRole("button", { name: "Register" }).click();
    await expect(page.getByText(/match/i).first()).toBeVisible();
    await page.fill("#confirm", "Quiet-Harbour-4827");
    await page.getByRole("button", { name: "Register" }).click();
    await expect(page.getByText(/approv|pending|received|created/i).first()).toBeVisible();
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", "Quiet-Harbour-4827");
    await page.click("button[type=submit]");
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("a supplier opening an administrator page sees a plain 'not available' message, not data or a crash", async ({ page }) => {
    await signIn(page, ACCOUNTS.supplier1);
    for (const path of ["/users", "/audit", "/roles"]) {
      await page.goto(path);
      await expect(page.getByRole("alert").filter({ hasText: /administrator|not available|not allowed|do not have|forbidden/i }).first()).toBeVisible();
      await expect(page.getByText(/@demo\.test/)).toHaveCount(0); // no e-mail addresses (other users' data) on the page
    }
  });

  test("an empty list shows an empty-state message, not a blank table", async ({ page }) => {
    await signIn(page, ACCOUNTS.broker2);
    const created = await page.request.post("/api/tenders", {
      headers: { origin: "http://localhost:3100" },
      data: { title: `Stage25 empty tender ${Date.now()}`, description: "Synthetic tender with no bids.", category: "Goods", estimatedBudget: 1000, submissionDeadline: "2031-06-01T10:00:00.000Z", requirements: ["Licence"], evaluationCriteria: ["Price"] },
    });
    const id = ((await created.json()) as { data: { tender: { tenderId: string } } }).data.tender.tenderId;
    await page.goto(`/tenders/${id}/bids`);
    await expect(page.getByText(/No bids to show|not allowed while|sealed/i).first()).toBeVisible();
  });
});

test.describe("AI assistant chat (Stage 25)", () => {
  test("ask, follow up with Enter, Shift+Enter keeps a newline, failure can be retried, New chat resets; the AI never decides", async ({ page }) => {
    test.skip(!(await aiAvailable(page)), "no AI server is configured for this demo app");
    await signIn(page, ACCOUNTS.broker1);
    const bodies: Array<{ question: string; history: unknown[] }> = [];
    page.on("request", (r) => { if (r.url().endsWith("/api/assistant") && r.method() === "POST") bodies.push(JSON.parse(r.postData() ?? "{}")); });
    await page.goto("/assistant");
    await expect(page.locator(".chat-chip")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "New chat" })).toBeDisabled();
    await page.locator(".chat-chip").first().click();
    await expect(page.locator(".chat-msg-assistant:not(:has(.chat-typing))")).toHaveCount(1, { timeout: 60000 });
    expect(bodies[0].history).toHaveLength(0);
    await page.fill("#chat-input", "And what is the next step?");
    await page.press("#chat-input", "Enter");
    await expect(page.locator(".chat-msg-assistant")).toHaveCount(2, { timeout: 60000 });
    expect(bodies[1].history).toHaveLength(2);
    await page.fill("#chat-input", "line one");
    await page.press("#chat-input", "Shift+Enter");
    await page.keyboard.type("line two");
    expect(await page.inputValue("#chat-input")).toBe("line one\nline two");
    expect(bodies).toHaveLength(2);
    await page.fill("#chat-input", "x");
    await page.press("#chat-input", "Enter");
    await expect(page.locator(".chat-problem")).toHaveCount(1);
    expect(bodies).toHaveLength(2);
    // failure and retry
    let failNext = true;
    await page.route("**/api/assistant", (route) => { if (failNext) { failNext = false; void route.abort(); } else void route.continue(); });
    await page.fill("#chat-input", "A third question please");
    await page.press("#chat-input", "Enter");
    await expect(page.locator(".chat-msg-failed")).toHaveCount(1, { timeout: 20000 });
    await page.click(".chat-retry");
    await expect(page.locator(".chat-msg-failed")).toHaveCount(0, { timeout: 60000 });
    await expect(page.locator(".chat-msg-assistant")).toHaveCount(3, { timeout: 60000 });
    // human authority: nothing on the page lets the assistant approve or award
    await expect(page.getByRole("button", { name: /approve|award|accept bid/i })).toHaveCount(0);
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.locator(".chat-msg")).toHaveCount(0);
    // conversation text is not kept in the browser
    expect(await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes("third question"))).toBe(false);
  });

  test("assistant and forms stay usable on a phone-width screen", async ({ page }) => {
    await signIn(page, ACCOUNTS.broker1);
    await page.setViewportSize({ width: 375, height: 700 });
    for (const path of ["/assistant", "/tenders/new", "/login"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(wide, `${path} overflows horizontally at 375px`).toBe(false);
    }
    await page.goto("/assistant");
    await expect(page.locator("#chat-input")).toBeVisible();
    const box = await page.locator("#chat-input").boundingBox();
    expect(box && box.width > 200).toBe(true);
  });
});
