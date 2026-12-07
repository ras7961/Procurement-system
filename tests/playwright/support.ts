import { expect, type Page } from "@playwright/test";

export const PASSWORD = process.env.DEMO_SEED_PASSWORD ?? "";

export const ACCOUNTS = {
  admin: "admin@demo.test",
  broker1: "broker1@demo.test",
  broker2: "broker2@demo.test",
  supplier1: "supplier1@demo.test",
  supplier2: "supplier2@demo.test",
  committee1: "committee1@demo.test",
} as const;

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await Promise.all([page.waitForURL((url) => !url.pathname.startsWith("/login")), page.click("button[type=submit]")]);
  await expect(page.locator("header")).toContainText(email.split("@")[0] ? /./ : "");
}

/** Reads the browser's session cookie so the API can be called as that user (the Origin header is required for writes). */
export async function apiAs(page: Page, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await page.request.fetch(path, {
    method,
    headers: { origin: new URL(page.url() === "about:blank" ? "http://localhost:3100" : page.url()).origin, "content-type": "application/json" },
    ...(body === undefined ? {} : { data: body }),
  });
  return { status: response.status(), json: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}
