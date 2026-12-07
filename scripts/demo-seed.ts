/**
 * Stage 10.2 — seeds (or resets and re-seeds) the isolated DEMO database with synthetic data.
 *
 *   npm run demo:seed                 seed an empty demo database (does nothing if it is already seeded)
 *   npm run demo:reset -- --confirm-reset=<demo database name>     drop the demo database's collections, then seed again
 *
 * Required environment (put it in .env.local, never commit it):
 *   MONGODB_DEMO_URI, MONGODB_DEMO_DB_NAME (must look like procurement_demo or procurement_demo_<suffix>), DEMO_SEED_PASSWORD (12+ characters).
 * It never runs at application start-up, never uses MONGODB_URI, and refuses production and non-demo database names.
 */
import { existsSync } from "node:fs";
import { isResetConfirmed, resolveDemoDatabase, validateSeedPassword } from "@/infrastructure/configuration/DemoDatabaseGuard";
import { inspectDemoDatabase, resetDemoDatabase, seedDemoDatabase } from "./demo/seeder";

for (const file of [".env.local", ".env"]) {
  // Variables that are already set always win.
  if (existsSync(file)) process.loadEnvFile(file);
}

const wantsReset = process.argv.includes("--reset");
const fail = (lines: string[]): never => {
  for (const line of lines) console.error(`  - ${line}`);
  process.exit(1);
};

const resolution = resolveDemoDatabase(process.env);
if (!resolution.ok) {
  console.error("Demo seeding refused. Fix these settings:");
  fail(resolution.problems);
} else {
  const { settings } = resolution;
  const passwordProblems = validateSeedPassword(process.env);
  if (passwordProblems.length > 0) {
    console.error("Demo seeding refused. Fix these settings:");
    fail(passwordProblems);
  }
  console.log(`Target: demo database "${settings.dbName}" (connection details are not shown).`);
  try {
    if (wantsReset) {
      if (!isResetConfirmed(process.argv, settings.dbName)) {
        console.error(`Reset refused: add --confirm-reset=${settings.dbName} to confirm. Nothing was changed.`);
        process.exit(1);
      }
      await resetDemoDatabase(settings, (line) => console.log(line));
    } else {
      const state = await inspectDemoDatabase(settings);
      if (state === "partial") {
        console.error("The demo database contains data that was not created by the demo seeder. Nothing was changed. Run: npm run demo:reset -- --confirm-reset=" + settings.dbName);
        process.exit(1);
      }
    }
    const summary = await seedDemoDatabase(settings, process.env.DEMO_SEED_PASSWORD ?? "", (line) => console.log(line));
    if (summary.outcome === "seeded") console.log(`Done: ${summary.users} users and ${summary.tenders} tenders seeded. Accounts are listed in docs/USER_TESTING_GUIDE.md; the password is your DEMO_SEED_PASSWORD.`);
    process.exit(0);
  } catch (error) {
    // Messages from the seeder name steps and HTTP statuses only; they never contain credentials.
    console.error(`Demo seeding failed: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exit(1);
  }
}
