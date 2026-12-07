/**
 * Scheduled notification worker (Stage 6G). Run with:
 *   npm run worker:notifications            runs until SIGINT/SIGTERM
 *   npm run worker:notifications -- --once  one run, then exit (for cron or an operator)
 * Off unless NOTIFICATION_WORKER_ENABLED=true. Needs the same environment as the web application (MONGODB_URI, MONGODB_DB_NAME, ...),
 * read from the environment or from .env.local / .env (variables already set always win). It prints no setting values.
 */
import { existsSync } from "node:fs";
import { createContainer } from "@/infrastructure/container";
import { runNotificationWorker } from "./notificationWorkerRunner";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const exitCode = await runNotificationWorker({
  env: process.env,
  args: process.argv.slice(2),
  createRuntime: () => {
    const container = createContainer();
    return { runner: container.notificationRunner, logger: container.logger, closeStorage: () => container.mongoDB.closeConnection() };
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
