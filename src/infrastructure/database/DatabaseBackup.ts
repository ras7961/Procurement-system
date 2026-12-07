import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { EJSON } from "bson";
import type { Db, Document, IndexSpecification } from "mongodb";

/**
 * Portable logical backup and restore of ONE database (Stage 14).
 *
 * A backup directory holds one `<collection>.jsonl` file per collection (canonical Extended JSON, so ObjectIds, dates and decimals keep their
 * types), `indexes.json`, and `manifest.json` with document counts and SHA-256 checksums. Restoring verifies the checksums before writing and
 * only writes into an EMPTY database. For large production deployments `mongodump`/`mongorestore` remain the recommended tools
 * (docs/OPERATIONS_BACKUP.md); this exists so a backup can be taken and a restore proven with nothing but Node.js and the application's own driver.
 */
export interface BackupManifest {
  readonly format: 1;
  readonly createdAt: string;
  readonly sourceDatabase: string;
  readonly collections: Record<string, { documents: number; sha256: string }>;
}

interface StoredIndex {
  readonly key: Record<string, number | string>;
  readonly options: Record<string, unknown>;
}

const BATCH = 500;
const sha256Of = async (file: string): Promise<string> => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
};

const userCollections = async (db: Db): Promise<string[]> =>
  (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((name) => !name.startsWith("system.")).sort();

/** Writes the backup into `directory` (created with owner-only permissions). Reads the database only; nothing in it is changed. */
export async function exportDatabase(db: Db, directory: string): Promise<BackupManifest> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const collections: Record<string, { documents: number; sha256: string }> = {};
  const indexes: Record<string, StoredIndex[]> = {};

  for (const name of await userCollections(db)) {
    const file = path.join(directory, `${name}.jsonl`);
    const stream = createWriteStream(file, { mode: 0o600 });
    let documents = 0;
    for await (const document of db.collection(name).find({})) {
      if (!stream.write(`${EJSON.stringify(document, { relaxed: false })}\n`)) await once(stream, "drain");
      documents += 1;
    }
    stream.end();
    await once(stream, "finish");
    collections[name] = { documents, sha256: await sha256Of(file) };
    indexes[name] = (await db.collection(name).indexes())
      .filter((index) => index.name !== "_id_")
      .map((index) => {
        const { key, ...options } = index as unknown as { key: Record<string, number | string> } & Record<string, unknown>;
        delete options.v;
        delete options.ns;
        return { key, options };
      });
  }

  const manifest: BackupManifest = { format: 1, createdAt: new Date().toISOString(), sourceDatabase: db.databaseName, collections };
  await writeFile(path.join(directory, "indexes.json"), JSON.stringify(indexes, null, 2), { mode: 0o600 });
  await writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  return manifest;
}

export interface RestoreResult {
  readonly collections: number;
  readonly documents: number;
}

/**
 * Restores a backup into `db`. Refuses unless the target database is empty, and refuses if any file does not match its recorded checksum
 * (so a damaged or edited backup is never half-applied). The caller has already decided that `db` is the intended target.
 */
export async function importDatabase(db: Db, directory: string): Promise<RestoreResult> {
  const manifest = JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8")) as BackupManifest;
  if (manifest.format !== 1) throw new Error("unsupported backup format");

  for (const name of await userCollections(db)) {
    if ((await db.collection(name).estimatedDocumentCount()) > 0) throw new Error("the restore target is not empty; restore only into an empty database");
  }
  for (const [name, info] of Object.entries(manifest.collections)) {
    if ((await sha256Of(path.join(directory, `${name}.jsonl`))) !== info.sha256) throw new Error(`backup file for "${name}" does not match its checksum; the backup is damaged or was edited`);
  }

  let total = 0;
  for (const [name, info] of Object.entries(manifest.collections)) {
    const collection = db.collection(name);
    let batch: Document[] = [];
    let count = 0;
    const lines = createInterface({ input: createReadStream(path.join(directory, `${name}.jsonl`)), crlfDelay: Infinity });
    for await (const line of lines) {
      if (line === "") continue;
      batch.push(EJSON.parse(line, { relaxed: false }) as Document);
      if (batch.length === BATCH) {
        await collection.insertMany(batch);
        count += batch.length;
        batch = [];
      }
    }
    if (batch.length > 0) {
      await collection.insertMany(batch);
      count += batch.length;
    }
    if (count !== info.documents) throw new Error(`restored ${count} documents for "${name}" but the manifest lists ${info.documents}`);
    total += count;
  }

  const indexes = JSON.parse(await readFile(path.join(directory, "indexes.json"), "utf8")) as Record<string, StoredIndex[]>;
  for (const [name, list] of Object.entries(indexes)) {
    for (const index of list) await db.collection(name).createIndex(index.key as IndexSpecification, index.options);
  }
  return { collections: Object.keys(manifest.collections).length, documents: total };
}
