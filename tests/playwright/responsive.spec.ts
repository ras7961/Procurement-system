import { expect, test } from "@playwright/test";
import { ACCOUNTS, signIn } from "./support";

const PAGES: Record<string, string[]> = {
  admin: ["/dashboard", "/tenders", "/users", "/roles", "/reports", "/awards", "/notifications", "/audit"],
  broker1: ["/dashboard", "/tenders", "/tenders/new", "/suppliers", "/contracts", "/reports"],
  supplier1: ["/dashboard", "/tenders", "/bids", "/suppliers/me"],
  committee1: ["/dashboard", "/tenders"],
};

for (const width of [375, 768, 1280]) {
  for (const [who, paths] of Object.entries(PAGES)) {
    test(`${who} pages do not overflow horizontally at ${width}px`, async ({ browser }) => {
      const page = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage();
      await signIn(page, ACCOUNTS[who as keyof typeof ACCOUNTS]);
      for (const path of paths) {
        await page.goto(path);
        await page.waitForSelector("h1");
        await page.waitForTimeout(800);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${who} ${path} at ${width}px`).toBeLessThanOrEqual(1);
      }
    });
  }
}
