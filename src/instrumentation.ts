/**
 * Next.js calls this once when the server starts.
 *  1. Stage 26: checks the configuration. In production an invalid configuration stops the server with a clear message that names
 *     settings only (never values); elsewhere problems are only reported.
 *  2. Starts the in-process jobs (automatic tender closing and notification delivery).
 *  3. Stage 26: registers a graceful shutdown that stops the jobs and closes the MongoDB connection.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { enforceStartupCheck } = await import("@/infrastructure/startup/StartupCheck");
  enforceStartupCheck(process.env);
  const { jobSettingsFrom, startInProcessJobs, stopInProcessJobs } = await import("@/infrastructure/scheduling/InProcessJobs");
  const { getContainer } = await import("@/infrastructure/container");
  const { registerGracefulShutdown } = await import("@/infrastructure/startup/GracefulShutdown");
  startInProcessJobs(() => getContainer(), jobSettingsFrom(process.env));
  registerGracefulShutdown({ stopJobs: stopInProcessJobs, closeDatabase: () => getContainer().mongoDB.closeConnection() });
}
