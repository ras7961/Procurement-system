import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { LocalDocumentStorage } from "@/infrastructure/storage/LocalDocumentStorage";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { MongoBidRepository } from "@/repositories/MongoBidRepository";
import { MongoCommitteeAssignmentRepository } from "@/repositories/MongoCommitteeAssignmentRepository";
import { MongoDocumentRepository } from "@/repositories/MongoDocumentRepository";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { MongoSupplierRepository } from "@/repositories/MongoSupplierRepository";
import { MongoTenderRepository } from "@/repositories/MongoTenderRepository";
import { MongoUserRepository } from "@/repositories/MongoUserRepository";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { BidSubmissionUseCase } from "@/usecases/bid/BidSubmissionUseCase";
import { DocumentAccessPolicy } from "@/usecases/document/DocumentAccessPolicy";
import { DocumentManagementUseCase } from "@/usecases/document/DocumentManagementUseCase";
import { addUser, buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { pdf } from "../support/documentFiles";
import { makeDoc, runDocumentContract } from "../support/documentRepositoryContract";
import { TENDER_NOW } from "../support/fixtures";

/**
 * REAL MongoDB tests for Stage 8 (document metadata) plus the REAL local-disk storage. Run only against servers named by
 *   MONGODB_TEST_REPLICA_URI (replica set)   MONGODB_TEST_STANDALONE_URI (standalone)
 * and SKIPPED otherwise (never reported as passed). Each test gets a throw-away database and a throw-away storage directory.
 * The document repository uses single-document atomic operations only, so the SAME tests run on both topologies.
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Document tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
const dirs: string[] = [];
afterAll(async () => {
  for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); }
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}
async function storageDir() { const d = await mkdtemp(path.join(tmpdir(), "docs-it-")); dirs.push(d); return d; }

for (const target of TARGETS) {
  const uri = target.uri;
  describe.skipIf(uri === null)(`REAL MongoDB (${target.name}): Stage 8 documents`, () => {
    runDocumentContract(`REAL MongoDB ${target.name}`, () => new MongoDocumentRepository(connect(uri!)));

    it("creates the unique (seriesId, version) and storageKey indexes and the database itself rejects duplicates", async () => {
      const connection = connect(uri!);
      const repo = new MongoDocumentRepository(connection);
      const a = makeDoc();
      await repo.create(a);
      const db = await connection.getDatabase();
      const indexes = await db.collection("documents").indexes();
      expect(indexes.find((i) => i.name === "seriesId_version_unique")).toMatchObject({ unique: true, key: { seriesId: 1, version: 1 } });
      expect(indexes.find((i) => i.name === "storageKey_unique")).toMatchObject({ unique: true, key: { storageKey: 1 } });
      await expect(db.collection("documents").insertOne({ _id: "raw", seriesId: a.seriesId, version: 1, storageKey: "f".repeat(32) } as never)).rejects.toMatchObject({ code: 11000 });
      await expect(db.collection("documents").insertOne({ _id: "raw2", seriesId: "other", version: 1, storageKey: a.storageKey } as never)).rejects.toMatchObject({ code: 11000 });
    });

    it("file bytes are NOT in MongoDB: the stored record holds metadata and a random key only", async () => {
      const connection = connect(uri!);
      const repo = new MongoDocumentRepository(connection);
      const d = makeDoc();
      await repo.create(d);
      const raw = await (await connection.getDatabase()).collection("documents").findOne({ _id: d.documentId as never });
      expect(Object.keys(raw!).sort()).toEqual(["_id", "category", "deletedAt", "deletedBy", "description", "entityId", "entityType", "mimeType", "originalFilename", "seriesId", "sha256", "sizeBytes", "status", "storageKey", "uploadedAt", "uploadedBy", "version"]);
    });

    it("END TO END on real MongoDB + real disk: upload -> sealed bid refused to staff -> owner downloads -> close -> broker downloads -> concurrent versions", async () => {
      const connection = connect(uri!);
      const users = new MongoUserRepository(connection);
      const roles = new MongoRoleRepository(connection);
      const tenders = new MongoTenderRepository(connection);
      const bids = new MongoBidRepository(connection);
      const suppliers = new MongoSupplierRepository(connection);
      const awards = new MongoAwardRepository(connection);
      const assignments = new MongoCommitteeAssignmentRepository(connection);
      await new SeedRolesUseCase(roles).execute();
      const repos = { users, roles, tenders, bids, suppliers } as unknown as ScenarioRepos;
      const authorize = new AuthorizeUseCase(users, roles);
      const clock = { now: TENDER_NOW };
      const bidUseCase = new BidSubmissionUseCase(authorize, bids, tenders, suppliers, () => clock.now, undefined, assignments);
      const unused = undefined as never;
      const policy = new DocumentAccessPolicy(authorize, tenders, suppliers, bids, awards, unused, unused, assignments, unused, unused, (i) => bidUseCase.getBid(i), () => clock.now);
      const dir = await storageDir();
      const useCase = new DocumentManagementUseCase(new MongoDocumentRepository(connection), new LocalDocumentStorage(dir), policy, 1024 * 1024, () => clock.now);

      const s = await buildAwardScenario(repos, { tenderStatus: "Published", withReport: false });
      const supplierUserId = s.supplierUser.userId;
      const admin = await addUser(repos, "Administrator");
      const dto = await useCase.upload({ actingUserId: supplierUserId, entityType: "bid", entityId: s.bid.bidId, category: "financial_proposal", filename: "prices.pdf", declaredMimeType: "application/pdf", bytes: pdf("prices") });
      expect((await readdir(dir, { recursive: true })).some((n) => /[a-f0-9]{32}$/.test(n))).toBe(true);

      const code = async (run: () => Promise<unknown>) => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? (e as Error).stack; } };
      expect(await code(() => useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }))).toBe("DOCUMENT_NOT_FOUND"); // sealed
      expect(await code(() => useCase.list({ actingUserId: admin.userId, entityType: "bid", entityId: s.bid.bidId }))).toBe("DOCUMENT_NOT_FOUND");
      const own = await useCase.download({ actingUserId: supplierUserId, documentId: dto.documentId });
      expect(Buffer.from(own.bytes).toString()).toContain("prices");
      await tenders.updateStatus(s.tenderId, "Closed");
      expect(await code(() => useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }))).toBe("OK");
      expect(await code(() => useCase.upload({ actingUserId: supplierUserId, entityType: "bid", entityId: s.bid.bidId, category: "attachment", filename: "late.pdf", declaredMimeType: null, bytes: pdf("late") }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");

      // concurrent version uploads on a tender document: all end up as distinct versions or a clean retry-refusal; none is lost or duplicated
      const open2 = await buildAwardScenario(repos, { tenderStatus: "Published", withReport: false });
      const base = await useCase.upload({ actingUserId: open2.broker.userId, entityType: "tender", entityId: open2.tenderId, category: "specification", filename: "s.pdf", declaredMimeType: null, bytes: pdf("v1") });
      const results = await Promise.allSettled([1, 2, 3, 4].map((i) => useCase.uploadNewVersion({ actingUserId: open2.broker.userId, documentId: base.documentId, filename: `v${i}.pdf`, declaredMimeType: null, bytes: pdf(`v${i}`) })));
      const won = results.filter((r) => r.status === "fulfilled").length;
      expect(won).toBeGreaterThanOrEqual(1);
      for (const r of results) if (r.status === "rejected") expect((r.reason as { code: string }).code).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
      const detail = await useCase.get({ actingUserId: open2.broker.userId, documentId: base.documentId });
      expect(detail.versions.length).toBe(1 + won);
      expect(new Set(detail.versions.map((v) => v.version)).size).toBe(1 + won); // no duplicate version numbers (the unique index decided the race)
      const files = (await readdir(dir, { recursive: true })).filter((n) => /[a-f0-9]{32}$/.test(n));
      expect(files.length).toBe(1 /* bid doc */ + 1 + won); // the losers' bytes were removed
      const stranger = (await addUser(repos, "Procurement Broker")).userId;
      expect(await code(() => useCase.download({ actingUserId: stranger, documentId: base.documentId }))).toBe("DOCUMENT_NOT_FOUND");
    });
  });
}
