import { execSync } from "node:child_process";

/** Seeds the demo database once before the browser tests (idempotent: does nothing if it is already seeded). */
export default function globalSetup(): void {
  for (const name of ["MONGODB_DEMO_URI", "MONGODB_DEMO_DB_NAME", "DEMO_SEED_PASSWORD"]) {
    if (!process.env[name]) throw new Error(`${name} must be set to run the browser tests (see .env.demo.example)`);
  }
  execSync("npm run demo:seed", { stdio: "inherit", env: process.env });
}
