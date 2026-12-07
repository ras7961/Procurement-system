/**
 * Stage 10.2 — starts the web application in DEMO MODE against the isolated demo database.
 *
 *   npm run demo:dev      development server (port 3100 unless PORT is set)
 *   npm run demo:start    production server (run `npm run build` first)
 *
 * It validates the demo settings, refuses production and non-demo databases, points the app at the demo database ONLY for this process
 * (your normal .env.local is not modified), names the demo Administrator as the award-authority administrator, and generates a
 * temporary JWT secret (sessions end when the server stops). The normal `npm run dev` is unaffected.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolveDemoDatabase } from "@/infrastructure/configuration/DemoDatabaseGuard";
import { createContainer } from "@/infrastructure/container";
import { ADMIN } from "./demo/data";
import { inspectDemoDatabase } from "./demo/seeder";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const mode = process.argv.includes("--start") ? "start" : "dev";
const resolution = resolveDemoDatabase(process.env);
if (!resolution.ok) {
  console.error("Demo mode refused. Fix these settings:");
  for (const problem of resolution.problems) console.error(`  - ${problem}`);
  process.exit(1);
} else {
  const { settings } = resolution;
  if ((await inspectDemoDatabase(settings)) !== "seeded") {
    console.error(`The demo database "${settings.dbName}" is not seeded yet. Run: npm run demo:seed`);
    process.exit(1);
  }

  // Find the demo Administrator's id (the award-authority administrator) through the app's own repository.
  const probe = createContainer({ NODE_ENV: "development", MONGODB_URI: settings.uri, MONGODB_DB_NAME: settings.dbName, LOG_LEVEL: "error" });
  const admin = await probe.userRepository.findByEmail(ADMIN.email);
  await probe.mongoDB.closeConnection().catch(() => undefined);
  if (admin === null) {
    console.error("The demo Administrator account was not found. Reset and seed the demo database again.");
    process.exit(1);
  }

  const port = process.env.PORT ?? "3100";
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MONGODB_URI: settings.uri,
    MONGODB_DB_NAME: settings.dbName,
    PROCUREMENT_DEMO_MODE: "1",
    PORT: port,
    APP_ORIGIN: `http://localhost:${port}`,
    JWT_SECRET: randomBytes(32).toString("hex"),
    AWARD_AUTHORITY_ADMIN_USER_IDS: admin.userId,
  };
  delete childEnv.DEMO_SEED_PASSWORD; // the web server never needs it
  console.log(`Demo mode (${mode}) on http://localhost:${port} using the demo database "${settings.dbName}". The normal database is not used.`);
  // Start Next.js with the current Node directly. Spawning "npx" fails on Windows (it is npx.cmd, "spawn npx ENOENT").
  const nextCli = createRequire(`${process.cwd()}/package.json`).resolve("next/dist/bin/next");
  const child = spawn(process.execPath, [nextCli, mode, "-p", port], { stdio: "inherit", env: childEnv });
  child.on("error", (error) => { console.error(`Could not start Next.js: ${error.message}`); process.exit(1); });
  child.on("exit", (code) => process.exit(code ?? 0));
}
