import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { parseDocumentStorageSettings } from "@/infrastructure/configuration/DocumentStorageConfiguration";

/**
 * Stage 26: the production start-up check. A pure function of an environment object (easy to test).
 *
 * In production the server must not start with a configuration that would only fail later (a missing database setting, a placeholder
 * signing secret, a cookie that browsers would refuse). Problems and warnings name SETTINGS only; values are never included.
 * Outside production the same problems are reported but nothing stops the server (development keeps its safe defaults).
 */
export interface StartupReport {
  readonly production: boolean;
  /** Stop the server when non-empty in production. */
  readonly problems: string[];
  /** Worth fixing, but the server can run. */
  readonly warnings: string[];
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function evaluateStartup(env: Readonly<Record<string, string | undefined>>): StartupReport {
  const configuration = new EnvironmentConfiguration(env);
  const production = configuration.isProduction();
  const problems: string[] = [];
  const warnings: string[] = [];

  const status = configuration.validateConfiguration();
  if (!status.valid) problems.push(...status.issues);

  const storage = parseDocumentStorageSettings(env as Record<string, string | undefined>);
  if (!storage.ok) problems.push(...storage.problems);

  if (production) {
    // The schema's production rules only run once the basic settings parse, so name every missing production setting here too.
    for (const name of ["MONGODB_URI", "MONGODB_DB_NAME", "JWT_SECRET", "APP_ORIGIN"]) {
      if (!env[name]?.trim() && !problems.some((p) => p.startsWith(`${name}:`))) problems.push(`${name}: is required in production`);
    }
    const origin = env.APP_ORIGIN?.trim();
    if (origin) {
      try {
        const url = new URL(origin);
        // The session cookie is Secure in production, so browsers only keep it over https (loopback is exempt, for a local production run).
        if (url.protocol !== "https:" && !LOOPBACK_HOSTS.has(url.hostname)) {
          problems.push("APP_ORIGIN: must use https in production (the session cookie is Secure)");
        }
      } catch {
        /* an unparsable origin is already reported by the schema */
      }
    }
    if (env.PROCUREMENT_DEMO_MODE !== undefined && env.PROCUREMENT_DEMO_MODE !== "") {
      problems.push("PROCUREMENT_DEMO_MODE: must not be set in production (demo banner and demo data are for the isolated demo database only)");
    }
    if (!env.AWARD_AUTHORITY_ADMIN_USER_IDS?.trim()) {
      warnings.push("AWARD_AUTHORITY_ADMIN_USER_IDS is not set: nobody can assign award approval authority until it is");
    }
    if (!env.LLAMA_SERVER_URL?.trim() || env.AI_ENABLED === "false") {
      warnings.push("AI assistant is not configured: core procurement works, AI features report unavailable");
    }
  }
  return { production, problems, warnings };
}

/**
 * Runs the check, logs warnings and problems (setting names only) and, in production with problems, stops the process with exit code 1.
 * Lives here (not in instrumentation.ts) because process.exit is a Node.js-only API that Next.js refuses to compile in that file.
 */
export function enforceStartupCheck(env: Readonly<Record<string, string | undefined>>): StartupReport {
  const report = evaluateStartup(env);
  for (const warning of report.warnings) console.warn(`[startup] warning: ${warning}`);
  for (const problem of report.problems) console.error(`[startup] configuration problem: ${problem}`);
  if (report.production && report.problems.length > 0) {
    console.error("[startup] refusing to start in production with an invalid configuration");
    process.exit(1);
  }
  return report;
}
