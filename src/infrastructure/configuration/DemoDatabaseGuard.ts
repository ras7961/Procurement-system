/**
 * Stage 10.2 — safeguards for the isolated demo / manual-testing database.
 *
 * The demo seed, reset and launcher all pass through resolveDemoDatabase() before they touch MongoDB. It is a pure function of an
 * environment object, so it is easy to test, and its messages name SETTINGS only: connection strings, credentials and passwords are
 * never echoed.
 *
 * The demo database is selected ONLY by its own variables (MONGODB_DEMO_URI, MONGODB_DEMO_DB_NAME). The normal MONGODB_URI /
 * MONGODB_DB_NAME are never used to choose it; they are read only to make sure the demo choice does not collide with them.
 */

/** A demo database name must look like `procurement_demo`, `procurement_demo_2026`, `procurement_demo_ui_test` (lowercase, at most 3 suffixes). */
export const DEMO_DB_NAME_PATTERN = /^procurement_demo(_[a-z0-9]{1,20}){0,3}$/;

/** Names that must never be treated as demo databases, whatever else is configured. */
const RESERVED_DB_NAMES = new Set(["admin", "local", "config", "test", "procurement", "procurement_dev", "procurement_prod", "procurement_production"]);

export const DEMO_SEED_PASSWORD_MIN_LENGTH = 12;

export type EnvironmentSource = Readonly<Record<string, string | undefined>>;

export interface DemoDatabaseSettings {
  readonly uri: string;
  readonly dbName: string;
}

export type DemoDatabaseResolution = { ok: true; settings: DemoDatabaseSettings } | { ok: false; problems: string[] };

/** Host names found in a mongodb:// or mongodb+srv:// URI (credentials, ports, path and options removed). Never throws. */
export function mongoHosts(uri: string): string[] {
  const match = /^mongodb(?:\+srv)?:\/\/(.*)$/.exec(uri);
  if (match === null) return [];
  let rest = match[1] ?? "";
  const slash = rest.indexOf("/");
  const question = rest.indexOf("?");
  const cut = [slash, question].filter((i) => i >= 0);
  if (cut.length > 0) rest = rest.slice(0, Math.min(...cut));
  const at = rest.lastIndexOf("@");
  if (at >= 0) rest = rest.slice(at + 1);
  return rest
    .split(",")
    .map((hostPort) => (hostPort.startsWith("[") ? hostPort.slice(1, hostPort.indexOf("]")) : (hostPort.split(":")[0] ?? "")))
    .filter((host) => host !== "");
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Decides whether the environment describes a safe demo database. Every rule is checked and every problem is reported (by setting name).
 *
 *  - NODE_ENV must not be "production".
 *  - MONGODB_DEMO_URI and MONGODB_DEMO_DB_NAME must be set explicitly (the normal MONGODB_URI is never reused silently).
 *  - The name must match DEMO_DB_NAME_PATTERN and must not be a reserved/system name.
 *  - The name must differ from the normal MONGODB_DB_NAME.
 *  - Every host must be local (localhost / 127.0.0.1 / ::1) unless DEMO_ALLOW_REMOTE_HOST=yes is set deliberately.
 */
export function resolveDemoDatabase(env: EnvironmentSource): DemoDatabaseResolution {
  const problems: string[] = [];
  if (env.NODE_ENV === "production") problems.push("NODE_ENV is production: demo seeding and demo mode are never allowed in production");

  const uri = env.MONGODB_DEMO_URI?.trim() ?? "";
  const dbName = env.MONGODB_DEMO_DB_NAME?.trim() ?? "";
  if (uri === "") problems.push("MONGODB_DEMO_URI is required (the normal MONGODB_URI is never used for demo data)");
  else if (!/^mongodb(\+srv)?:\/\//.test(uri)) problems.push("MONGODB_DEMO_URI must start with mongodb:// or mongodb+srv://");
  if (dbName === "") problems.push("MONGODB_DEMO_DB_NAME is required");
  else if (!DEMO_DB_NAME_PATTERN.test(dbName)) problems.push("MONGODB_DEMO_DB_NAME must look like procurement_demo or procurement_demo_<suffix> (lowercase letters and digits)");
  else if (RESERVED_DB_NAMES.has(dbName)) problems.push("MONGODB_DEMO_DB_NAME is a reserved database name");

  const normalName = env.MONGODB_DB_NAME?.trim() ?? "";
  if (dbName !== "" && normalName !== "" && dbName === normalName) problems.push("MONGODB_DEMO_DB_NAME is the same as the normal MONGODB_DB_NAME");

  if (uri !== "" && /^mongodb(\+srv)?:\/\//.test(uri) && env.DEMO_ALLOW_REMOTE_HOST !== "yes") {
    const hosts = mongoHosts(uri);
    if (hosts.length === 0 || !hosts.every((host) => LOCAL_HOSTS.has(host.toLowerCase()))) {
      problems.push("MONGODB_DEMO_URI points at a non-local host; demo data is local-only (set DEMO_ALLOW_REMOTE_HOST=yes only for a dedicated demo server)");
    }
  }

  return problems.length > 0 ? { ok: false, problems } : { ok: true, settings: { uri, dbName } };
}

/** The seed password comes from DEMO_SEED_PASSWORD only; it is never defaulted. Returns the problems found (setting name only). */
export function validateSeedPassword(env: EnvironmentSource): string[] {
  const password = env.DEMO_SEED_PASSWORD ?? "";
  if (password === "") return ["DEMO_SEED_PASSWORD is required (a password of your choice, at least 12 characters; it is hashed and never printed)"];
  const problems: string[] = [];
  if (password.length < DEMO_SEED_PASSWORD_MIN_LENGTH) problems.push(`DEMO_SEED_PASSWORD must be at least ${DEMO_SEED_PASSWORD_MIN_LENGTH} characters`);
  if (/^(.)\1+$/.test(password) || /change.?me|password|12345678|qwerty/i.test(password)) problems.push("DEMO_SEED_PASSWORD is too easy to guess");
  return problems;
}

/** A destructive reset needs `--confirm-reset=<database name>` typed exactly. */
export function isResetConfirmed(argv: readonly string[], dbName: string): boolean {
  return argv.some((argument) => argument === `--confirm-reset=${dbName}`);
}
