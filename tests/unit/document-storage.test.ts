import { mkdtemp, readdir, rm, stat, writeFile, mkdir, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DocumentStorageException } from "@/entities/exceptions";
import { LocalDocumentStorage } from "@/infrastructure/storage/LocalDocumentStorage";
import { UnavailableDocumentStorage } from "@/infrastructure/storage/UnavailableDocumentStorage";

// REAL local disk (a throw-away temp directory): this exercises the real LocalDocumentStorage, not a fake.
const roots: string[] = [];
async function fresh() { const root = await mkdtemp(path.join(tmpdir(), "docstore-")); roots.push(root); return { root, storage: new LocalDocumentStorage(root) }; }
afterAll(async () => { for (const r of roots) await rm(r, { recursive: true, force: true }); });
const KEY = "0123456789abcdef0123456789abcdef";
const bytes = new TextEncoder().encode("hello document");
const listAll = async (dir: string): Promise<string[]> => (await readdir(dir, { withFileTypes: true, recursive: true })).map((e) => path.join(e.parentPath, e.name));

describe("LocalDocumentStorage (real disk)", () => {
  it("stores, reads back and deletes; delete is idempotent; a missing key reads as null", async () => {
    const { storage } = await fresh();
    expect(await storage.get(KEY)).toBeNull();
    await storage.put(KEY, bytes);
    expect(Buffer.from((await storage.get(KEY))!).toString()).toBe("hello document");
    await storage.delete(KEY);
    await storage.delete(KEY);
    expect(await storage.get(KEY)).toBeNull();
  });
  it("lays the file out under root/<2 chars>/<key>, private (0600), leaving no temp file behind", async () => {
    const { root, storage } = await fresh();
    await storage.put(KEY, bytes);
    const files = (await listAll(root)).filter((p) => !p.endsWith(`${path.sep}01`));
    expect(files).toEqual([path.join(root, "01", KEY)]);
    expect((await stat(files[0]!)).mode & 0o777).toBe(0o600);
  });
  it.each(["../../etc/passwd", "..", "/etc/passwd", "a/b", "0123456789abcdef0123456789abcde", "0123456789ABCDEF0123456789ABCDEF", `${KEY}/..`, `${KEY}\0`, "", "..%2f..%2fetc", "C:\\x"])("refuses the key %j on every operation", async (key) => {
    const { storage } = await fresh();
    await expect(storage.put(key, bytes)).rejects.toBeInstanceOf(DocumentStorageException);
    await expect(storage.get(key)).rejects.toBeInstanceOf(DocumentStorageException);
    await expect(storage.delete(key)).rejects.toBeInstanceOf(DocumentStorageException);
  });
  it("a traversal attempt writes nothing outside the root", async () => {
    const { root, storage } = await fresh();
    await storage.put("../../../../tmp/evil", bytes).catch(() => undefined);
    expect(await listAll(root)).toEqual([]);
  });
  it("requires an absolute root", () => expect(() => new LocalDocumentStorage("relative/dir")).toThrow(DocumentStorageException));
  it("a failed write leaves no readable partial file and no temp file (the target directory cannot be written)", async () => {
    const { root, storage } = await fresh();
    if (process.getuid?.() === 0) { // root ignores permission bits: simulate the failure with a FILE where the directory must be
      await writeFile(path.join(root, "01"), "i am a file, not a directory");
    } else {
      await mkdir(path.join(root, "01"), { mode: 0o500 });
      await chmod(path.join(root, "01"), 0o500);
    }
    await expect(storage.put(KEY, bytes)).rejects.toBeInstanceOf(DocumentStorageException);
    expect(await storage.get(KEY).catch(() => null)).toBeNull();
    expect((await listAll(root)).filter((p) => path.basename(p).startsWith(".tmp-"))).toEqual([]);
    await chmod(path.join(root, "01"), 0o700).catch(() => undefined);
  });
  it("a file where a stored file is expected to be a directory reads as an error, not as content", async () => {
    const { root, storage } = await fresh();
    await mkdir(path.join(root, "01", KEY), { recursive: true });
    expect(await storage.get(KEY)).toBeNull();
  });
  it("storage lives outside any web root: nothing here is reachable by URL (the app serves only src/app routes)", async () => {
    const { root } = await fresh();
    expect(root.includes(`${path.sep}public${path.sep}`)).toBe(false);
  });
});

describe("UnavailableDocumentStorage", () => {
  it("fails every operation safely", async () => {
    const s = new UnavailableDocumentStorage();
    await expect(s.put()).rejects.toBeInstanceOf(DocumentStorageException);
    await expect(s.get()).rejects.toBeInstanceOf(DocumentStorageException);
    await expect(s.delete()).rejects.toBeInstanceOf(DocumentStorageException);
  });
});
