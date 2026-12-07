import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests (Stage 14). They run against the DEMO-mode server and the seeded demo database, so the seeded accounts and data are the
 * fixture. Required environment: MONGODB_DEMO_URI, MONGODB_DEMO_DB_NAME, DEMO_SEED_PASSWORD (see .env.demo.example and docs/USER_TESTING_GUIDE.md).
 * `npm run test:e2e` seeds the demo database first (a no-op when it is already seeded), builds nothing, and starts `demo:dev` on port 3100.
 */
const PORT = process.env.PORT ?? "3100";

export default defineConfig({
  testDir: "tests/playwright",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  globalSetup: "./tests/playwright/globalSetup.ts",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run demo:dev",
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "ignore",
  },
});
