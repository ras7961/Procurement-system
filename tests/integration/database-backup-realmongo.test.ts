import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Decimal128, MongoClient, ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportDatabase, importDatabase } from "@/infrastructure/database/DatabaseBackup";

/** Real MongoDB backup/restore round trip. Skipped (never reported as passed) unless MONGODB_TEST_STANDALONE_URI or MONGODB_TEST_REPLICA_URI is set. */
const URI = process.env.MONGODB_TEST_STANDALONE_URI?.trim() || process.env.MONGODB_TEST_REPLICA_URI?.trim() || null;
console.info(`[integration] Backup/restore tests: ${URI ? "AVAILABLE" : "none (SKIPPED)"}`);

describe.skipIf(URI === null)("backup and restore on a real MongoDB", () => {
  const suffix = randomBytes(5).toString("hex");
  const SOURCE = `backup_src_${suffix}`;
  const TARGET = `backup_dst_${suffix}`;
  let client: MongoClient;
  let dir: string;
  const when = new Date("2026-05-01T10:00:00Z");

  beforeAll(async () => {
    client = await MongoClient.connect(URI ?? "");
    dir = await mkdtemp(path.join(tmpdir(), "backup-test-"));
    const src = client.db(SOURCE);
    await src.collection("users").insertMany([
      { _id: new ObjectId(), email: "a@demo.test", createdAt: when, nested: { n: 1, list: [1, 2, { x: "y" }] } },
      { _id: new ObjectId(), email: "b@demo.test", createdAt: when, amount: Decimal128.fromString("12345.67") },
    ]);
    await src.collection("users").createIndex({ email: 1 }, { unique: true, name: "email_unique" });
    // more than one write batch, to exercise batching
    await src.collection("events").insertMany(Array.from({ length: 1234 }, (_, i) => ({ seq: i, at: when })));
    await src.createCollection("empty_collection");
  });
  afterAll(async () => {
    await client.db(SOURCE).dropDatabase();
    await client.db(TARGET).dropDatabase();
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("exports without changing the source and restores identical data and indexes into an empty database", async () => {
    const before = await client.db(SOURCE).collection("users").find().toArray();
    const manifest = await exportDatabase(client.db(SOURCE), dir);
    expect(manifest.collections.users?.documents).toBe(2);
    expect(manifest.collections.events?.documents).toBe(1234);
    expect(manifest.collections.empty_collection?.documents).toBe(0);
    expect(await client.db(SOURCE).collection("users").find().toArray()).toEqual(before); // source untouched

    const result = await importDatabase(client.db(TARGET), dir);
    expect(result.documents).toBe(2 + 1234);
    const restored = await client.db(TARGET).collection("users").find().toArray();
    expect(restored).toEqual(before); // ObjectIds, dates, decimals and nested values keep their types
    expect(await client.db(TARGET).collection("events").countDocuments()).toBe(1234);
    const indexes = await client.db(TARGET).collection("users").indexes();
    expect(indexes.some((i) => i.name === "email_unique" && i.unique === true)).toBe(true);
    await expect(client.db(TARGET).collection("users").insertOne({ email: "a@demo.test" })).rejects.toThrow(); // unique index is enforced again
  });

  it("refuses to restore into a database that already holds data", async () => {
    await expect(importDatabase(client.db(TARGET), dir)).rejects.toThrow(/not empty/);
  });

  it("refuses a damaged or edited backup and writes nothing", async () => {
    const empty = client.db(`${TARGET}_b`);
    const file = path.join(dir, "users.jsonl");
    const original = await readFile(file, "utf8");
    await writeFile(file, original.replace("a@demo.test", "z@demo.test"));
    await expect(importDatabase(empty, dir)).rejects.toThrow(/checksum/);
    expect((await empty.listCollections().toArray()).length).toBe(0);
    await writeFile(file, original);
    await empty.dropDatabase();
  });
});
