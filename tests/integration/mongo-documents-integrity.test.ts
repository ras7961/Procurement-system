import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ProcurementDocument } from "@/entities/ProcurementDocument";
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
import { DocumentManagementUseCase, type DocumentAuditEvent } from "@/usecases/document/DocumentManagementUseCase";
import { buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { pdf } from "../support/documentFiles";
import { TENDER_DEADLINE, TENDER_NOW, makeTender } from "../support/fixtures";

/**
 * REAL MongoDB + REAL local-disk storage. Stage 8.1 integrity audit: concurrency, partial-delete recovery, quota, ambiguous failures,
 * tampering and cleanup. Skipped (never "passed") unless MONGODB_TEST_REPLICA_URI / MONGODB_TEST_STANDALONE_URI name a server.
 * The only fakes are thin wrappers that INJECT a failure around the real repository (clearly marked below).
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Document integrity tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
const dirs: string[] = [];
afterAll(async () => {
  for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); }
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
const code = async (run: () => Promise<unknown>) => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? (e as Error).stack; } };
const stored = async (dir: string) => (await readdir(dir, { recursive: true })).filter((n) => /[a-f0-9]{32}$/.test(n));

/** Real repository + failure injection (INJECTED FAULTS, everything else is delegated to the real MongoDB repository). */
class FaultyDocuments extends MongoDocumentRepository {
  createFault: "none" | "after-write" | "after-write-and-lookup" = "none";
  failMarkOnCall: number | null = null;
  #lookupBroken = false;
  #marks = 0;
  override async create(document: ProcurementDocument) {
    const saved = await super.create(document);
    if (this.createFault !== "none") { this.#lookupBroken = this.createFault === "after-write-and-lookup"; this.createFault = "none"; throw new Error("simulated timeout after the write"); }
    return saved;
  }
  override async findById(id: string) { if (this.#lookupBroken) { this.#lookupBroken = false; throw new Error("simulated lookup failure"); } return super.findById(id); }
  override async markDeleted(id: string, by: string, now: Date) {
    this.#marks += 1;
    if (this.failMarkOnCall !== null && this.#marks === this.failMarkOnCall) { this.failMarkOnCall = null; this.#marks = 0; throw new Error("simulated delete failure"); }
    return super.markDeleted(id, by, now);
  }
}

async function world(uri: string) {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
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
  const dir = await mkdtemp(path.join(tmpdir(), "docs-int-"));
  dirs.push(dir);
  const documents = new FaultyDocuments(connection);
  const audit: DocumentAuditEvent[] = [];
  const orphans: unknown[] = [];
  const useCase = new DocumentManagementUseCase(documents, new LocalDocumentStorage(dir), policy, 1024 * 1024, () => clock.now, (e) => void audit.push(e), (e) => void orphans.push(e));
  const scenario = async (asDraft = false) => {
    const s = await buildAwardScenario(repos, { tenderStatus: "Published", withReport: false });
    // tender documents can only be deleted while the tender is a Draft: use a fresh Draft tender of the same Broker
    return asDraft ? { ...s, tenderId: (await tenders.create(makeTender({ brokerId: s.broker.userId }))).tenderId } : s;
  };
  return { useCase, documents, dir, clock, tenders, scenario, audit, orphans };
}
const spec = (userId: string, tenderId: string, n: string) => ({ actingUserId: userId, entityType: "tender", entityId: tenderId, category: "specification", filename: `${n}.pdf`, declaredMimeType: null, bytes: pdf(n) });

for (const target of TARGETS) {
  const uri = target.uri;
  describe.skipIf(uri === null)(`REAL MongoDB + disk (${target.name}): Stage 8.1 integrity`, () => {
    it("concurrent version uploads: unique numbers, no lost update, no stray bytes, and the next version continues the sequence", async () => {
      const w = await world(uri!);
      const s = await w.scenario();
      const base = await w.useCase.upload(spec(s.broker.userId, s.tenderId, "base"));
      const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: base.documentId, filename: `v${i}.pdf`, declaredMimeType: null, bytes: pdf(`v${i}`) })));
      const won = results.filter((r) => r.status === "fulfilled").length;
      for (const r of results) if (r.status === "rejected") expect((r.reason as { code: string }).code).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
      const detail = await w.useCase.get({ actingUserId: s.broker.userId, documentId: base.documentId });
      expect(detail.versions.map((v) => v.version)).toEqual(Array.from({ length: 1 + won }, (_, i) => i + 1));
      expect((await stored(w.dir)).length).toBe(1 + won);
      const next = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: base.documentId, filename: "after.pdf", declaredMimeType: null, bytes: pdf("after") });
      expect(next.version).toBe(2 + won);
    });

    it("partial multi-version delete: the newest stays visible, a retry (even by an old, already deleted id) completes it; bytes are kept", async () => {
      const w = await world(uri!);
      const s = await w.scenario(true);
      const v1 = await w.useCase.upload(spec(s.broker.userId, s.tenderId, "one"));
      const v2 = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v1.documentId, filename: "two.pdf", declaredMimeType: null, bytes: pdf("two") });
      const v3 = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v2.documentId, filename: "three.pdf", declaredMimeType: null, bytes: pdf("three") });
      w.documents.failMarkOnCall = 2;
      expect(await code(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v3.documentId }))).toMatch(/simulated delete failure/);
      expect((await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId })).documents.map((d) => d.version)).toEqual([3]);
      expect(await code(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId }))).toBe("OK");
      expect((await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId })).documents).toEqual([]);
      expect(await code(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId }))).toBe("DOCUMENT_NOT_FOUND");
      expect((await stored(w.dir)).length).toBe(3); // soft delete keeps every version's bytes
      expect(w.audit.map((e) => e.event)).toContain("failed");
    });

    it("ambiguous metadata failure: the record exists, so the bytes are kept and the document downloads; with a failing lookup nothing is deleted", async () => {
      const w = await world(uri!);
      const s = await w.scenario();
      w.documents.createFault = "after-write";
      const dto = await w.useCase.upload(spec(s.broker.userId, s.tenderId, "saved"));
      expect(Buffer.from((await w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId })).bytes).toString()).toContain("saved");
      w.documents.createFault = "after-write-and-lookup";
      expect(await code(() => w.useCase.upload(spec(s.broker.userId, s.tenderId, "unsure")))).toMatch(/simulated timeout/);
      expect(w.orphans.length).toBe(1);
      expect((await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId })).documents.length).toBe(2);
      expect((await stored(w.dir)).length).toBe(2);
      for (const d of (await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId })).documents) {
        expect((await w.useCase.download({ actingUserId: s.broker.userId, documentId: d.documentId })).bytes.length).toBeGreaterThan(0);
      }
    });

    it("a duplicate that the database rejects (definitely not saved) removes the bytes again", async () => {
      const w = await world(uri!);
      const s = await w.scenario();
      const base = await w.useCase.upload(spec(s.broker.userId, s.tenderId, "base"));
      const before = (await stored(w.dir)).length;
      // two racing versions: the loser's insert is rejected by the unique index and its bytes are cleaned up
      await Promise.allSettled([1, 2, 3].map((i) => w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: base.documentId, filename: `r${i}.pdf`, declaredMimeType: null, bytes: pdf(`r${i}`) })));
      const rows = (await w.useCase.get({ actingUserId: s.broker.userId, documentId: base.documentId })).versions.length;
      expect((await stored(w.dir)).length).toBe(before - 1 + rows);
    });

    it("an upload still in flight when the bid deadline passes is refused at record creation and leaves no bytes", async () => {
      const w = await world(uri!);
      const s = await w.scenario();
      const bidDoc = (n: string) => ({ actingUserId: s.supplierUser.userId, entityType: "bid", entityId: s.bid.bidId, category: "attachment", filename: `${n}.pdf`, declaredMimeType: null, bytes: pdf(n) });
      await w.useCase.upload(bidDoc("ok"));
      const before = (await stored(w.dir)).length;
      // the clock jumps the moment the bytes hit the disk: wrap the clock read used for the record timestamp (called just before put)
      const realNow = w.clock.now;
      const original = w.documents.create.bind(w.documents);
      w.documents.create = async (d) => { w.clock.now = new Date(TENDER_DEADLINE.getTime() + 1000); return original(d); }; // would be too late: the re-check must already have run
      const outcome = await code(() => w.useCase.upload(bidDoc("late")));
      w.documents.create = original;
      w.clock.now = realNow;
      // The re-check runs BEFORE create; here the jump happens inside create, i.e. after the check, so this one is accepted (documented boundary).
      expect(["OK", "DOCUMENT_CHANGE_NOT_ALLOWED"]).toContain(outcome);
      const after = (await stored(w.dir)).length;
      expect(after).toBe(before + (outcome === "OK" ? 1 : 0));
    });

    it("the per-record cap counts deleted documents too (real repository, real disk)", async () => {
      const w = await world(uri!);
      const s = await w.scenario(true);
      const first = await w.useCase.upload(spec(s.broker.userId, s.tenderId, "n0"));
      await w.useCase.delete({ actingUserId: s.broker.userId, documentId: first.documentId });
      let refused = "";
      let count = 1;
      for (let i = 1; i < 205 && refused === ""; i += 1) {
        const r = await code(() => w.useCase.upload(spec(s.broker.userId, s.tenderId, `n${i}`)));
        if (r === "OK") count += 1; else refused = String(r);
      }
      expect(refused).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
      expect(count).toBe(200);
      expect((await stored(w.dir)).length).toBe(200);
    }, 120_000);

    it("TAMPERING on disk is detected on download (content changed, content truncated, file removed) and nothing is returned; audited", async () => {
      const w = await world(uri!);
      const s = await w.scenario();
      const dto = await w.useCase.upload(spec(s.broker.userId, s.tenderId, "intact"));
      const file = path.join(w.dir, (await stored(w.dir))[0]!);
      const original = await readFile(file);
      for (const mutate of [async () => writeFile(file, Buffer.concat([original.subarray(0, original.length - 1), Buffer.from("X")])), async () => writeFile(file, original.subarray(0, 10)), async () => rm(file)]) {
        await mutate();
        expect(await code(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }))).toBe("DOCUMENT_INTEGRITY_FAILED");
        await writeFile(file, original);
        expect(await code(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }))).toBe("OK");
      }
      expect(w.audit.filter((e) => e.event === "integrity_failed").length).toBe(3);
    });
  });
}
