/**
 * Scheduled award reconciliation worker (Stage 6G). Run with:
 *   npm run worker:award-reconciliation            runs until SIGINT/SIGTERM
 *   npm run worker:award-reconciliation -- --once  one run, then exit (for cron or an operator)
 * Off unless AWARD_RECONCILIATION_ENABLED=true. Needs the same environment as the web application (MONGODB_URI, MONGODB_DB_NAME, ...),
 * read from the environment or from .env.local / .env (variables already set always win). It prints no setting values.
 */
import { existsSync } from "node:fs";
import { createContainer } from "@/infrastructure/container";
import { runAwardReconciliationWorker } from "./awardReconciliationWorkerRunner";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const exitCode = await runAwardReconciliationWorker({
  env: process.env,
  args: process.argv.slice(2),
  createRuntime: () => {
    const container = createContainer();
    return { runner: container.awardReconciliation, logger: container.logger, closeStorage: () => container.mongoDB.closeConnection() };
  },
  onShutdownSignal: (handler) => {
    const onInt = () => handler("SIGINT");
    const onTerm = () => handler("SIGTERM");
    process.once("SIGINT", onInt);
    process.once("SIGTERM", onTerm);
    return () => { process.off("SIGINT", onInt); process.off("SIGTERM", onTerm); };
  },
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
});
process.exit(exitCode);
