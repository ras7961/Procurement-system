import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { DocumentStorageException } from "@/entities/exceptions";
import { DOCUMENT_STORAGE_KEY_PATTERN, type DocumentStorageInterface } from "@/interfaces/services/DocumentStorageInterface";

/**
 * Stage 8 local-disk DocumentStorageInterface, for development and single-server deployments.
 * - The root directory is configuration (DOCUMENT_STORAGE_DIR), must be absolute and is never under a web root: nothing here is served.
 * - A key must be exactly 32 lowercase hex characters (so "..", separators and any client text are impossible); the path is
 *   root/<first two chars>/<key>. After joining, the resolved path is re-checked to be inside the root.
 * - put writes a private temp file (exclusive create, mode 0600), fsyncs, then renames it into place: a failed or interrupted write
 *   leaves no readable partial file, and the temp file is removed on failure.
 */
export class LocalDocumentStorage implements DocumentStorageInterface {
  readonly #root: string;
  constructor(rootDirectory: string) {
    if (!path.isAbsolute(rootDirectory)) throw new DocumentStorageException({ details: { reason: "storage directory must be absolute" } });
    this.#root = path.resolve(rootDirectory);
  }

  #locate(key: string): { dir: string; file: string } {
    if (typeof key !== "string" || !DOCUMENT_STORAGE_KEY_PATTERN.test(key)) throw new DocumentStorageException({ details: { reason: "invalid storage key" } });
    const dir = path.join(this.#root, key.slice(0, 2));
    const file = path.join(dir, key);
    if (!file.startsWith(this.#root + path.sep)) throw new DocumentStorageException({ details: { reason: "key escapes the storage root" } });
    return { dir, file };
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const { dir, file } = this.#locate(key);
    const temp = path.join(dir, `.tmp-${randomBytes(8).toString("hex")}`);
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const handle = await open(temp, "wx", 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error instanceof DocumentStorageException ? error : new DocumentStorageException({ cause: error });
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    const { file } = this.#locate(key);
    try {
      if (!(await stat(file)).isFile()) return null;
      return new Uint8Array(await readFile(file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
      throw new DocumentStorageException({ cause: error });
    }
  }

  async delete(key: string): Promise<void> {
    const { file } = this.#locate(key);
    try {
      await rm(file, { force: true });
    } catch (error) {
      throw new DocumentStorageException({ cause: error });
    }
  }
}
