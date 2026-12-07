import path from "node:path";
const DEFAULT_MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export interface DocumentStorageSettings { directory: string; maxFileBytes: number }
export type DocumentStorageSettingsResult = { ok: true; settings: DocumentStorageSettings } | { ok: false; problems: string[] };

/**
 * DOCUMENT_STORAGE_DIR (absolute path; default <cwd>/storage/documents, which is git-ignored and outside src/public) and
 * DOCUMENT_MAX_FILE_BYTES (1024 .. 52428800, default 10 MiB). Problems name settings only, never values.
 */
export function parseDocumentStorageSettings(env: Record<string, string | undefined>, cwd: string = process.cwd()): DocumentStorageSettingsResult {
  const problems: string[] = [];
  const rawDir = env.DOCUMENT_STORAGE_DIR?.trim();
  const directory = rawDir ? rawDir : path.join(cwd, "storage", "documents");
  if (!path.isAbsolute(directory)) problems.push("DOCUMENT_STORAGE_DIR must be an absolute path.");
  else {
    const normalized = path.resolve(directory);
    // (the turbopackIgnore markers stop the bundler treating these string checks as file access and tracing the whole project)
    const inside = (folder: string) => normalized === path.join(/* turbopackIgnore: true */ cwd, folder) || normalized.startsWith(path.join(/* turbopackIgnore: true */ cwd, folder) + path.sep);
    if (["public", "src", ".next"].some(inside)) problems.push("DOCUMENT_STORAGE_DIR must not be inside public, src or .next.");
  }
  let maxFileBytes = DEFAULT_MAX_DOCUMENT_BYTES;
  if (env.DOCUMENT_MAX_FILE_BYTES !== undefined && env.DOCUMENT_MAX_FILE_BYTES.trim() !== "") {
    const n = Number(env.DOCUMENT_MAX_FILE_BYTES);
    if (!Number.isInteger(n) || n < 1024 || n > 52428800) problems.push("DOCUMENT_MAX_FILE_BYTES must be a whole number from 1024 to 52428800.");
    else maxFileBytes = n;
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, settings: { directory: path.resolve(directory), maxFileBytes } };
}
