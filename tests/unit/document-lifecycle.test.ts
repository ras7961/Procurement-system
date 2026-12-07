import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { csv, pdf } from "../support/documentFiles";
import { createDocumentWorld, type DocumentWorld } from "../support/inMemoryDocumentWorld";
import { TENDER_NOW } from "../support/fixtures";

// IN-MEMORY test doubles only (no MongoDB, no disk): REAL use case, policy and existing procurement use cases.
let w: DocumentWorld;
beforeEach(async () => { w = await createDocumentWorld(); });
afterEach(() => w.dispose());
const outcome = async (run: () => Promise<unknown>): Promise<string> => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? `ERR:${String(e)}`; } };
const up = (actingUserId: string, entityId: string, name = "spec.pdf", bytes: Uint8Array = pdf(), extra: object = {}) =>
  w.useCase.upload({ actingUserId, entityType: "tender", entityId, category: "specification", filename: name, declaredMimeType: null, bytes, ...extra });

describe("upload, retrieval, listing", () => {
  it("stores bytes outside the record, returns safe metadata only, and a download returns identical bytes", async () => {
    const s = await w.biddingScenario();
    const bytes = pdf("original");
    const dto = await up(s.broker.userId, s.tenderId, "Spec v1.PDF", bytes, { description: "  First  " });
    expect(dto).toMatchObject({ version: 1, isCurrent: true, versionCount: 1, entityType: "tender", category: "specification", originalFilename: "Spec v1.PDF", mimeType: "application/pdf", sizeBytes: bytes.length, description: "First", uploadedByMe: true });
    expect(Object.keys(dto)).not.toContain("storageKey");
    const stored = [...w.documents.rows.values()][0]!;
    expect(w.storage.files.has(stored.storageKey)).toBe(true);
    expect(stored.storageKey).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(dto)).not.toContain(stored.storageKey);
    const file = await w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId });
    expect(Buffer.from(file.bytes).equals(Buffer.from(bytes))).toBe(true);
    expect(file).toMatchObject({ filename: "Spec v1.PDF", mimeType: "application/pdf" });
    expect(w.audit.map((e) => e.event)).toEqual(["uploaded", "downloaded"]);
    expect(JSON.stringify(w.audit)).not.toContain("Spec v1"); // audit lines carry ids only, never file names
  });
  it("the client's file name never becomes the storage key; two uploads of the same name get different keys", async () => {
    const s = await w.biddingScenario();
    await up(s.broker.userId, s.tenderId, "../../etc/passwd.pdf");
    await up(s.broker.userId, s.tenderId, "../../etc/passwd.pdf");
    const keys = [...w.storage.files.keys()];
    expect(new Set(keys).size).toBe(2);
    for (const k of keys) expect(k).toMatch(/^[a-f0-9]{32}$/);
    expect([...w.documents.rows.values()].map((d) => d.toProps().originalFilename)).toEqual(["passwd.pdf", "passwd.pdf"]);
  });
  it("lists current documents oldest first, and uploadedByMe is relative to the viewer", async () => {
    const s = await w.biddingScenario();
    const admin = await w.user("Administrator");
    await up(s.broker.userId, s.tenderId, "a.pdf");
    w.clock.now = new Date(TENDER_NOW.getTime() + 1000);
    await up(admin.userId, s.tenderId, "b.pdf");
    const asBroker = (await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId })).documents;
    expect(asBroker.map((d) => [d.originalFilename, d.uploadedByMe])).toEqual([["a.pdf", true], ["b.pdf", false]]);
  });
  it("a download whose stored bytes are missing or altered is refused (integrity), never returned", async () => {
    const s = await w.biddingScenario();
    const dto = await up(s.broker.userId, s.tenderId);
    const key = [...w.documents.rows.values()][0]!.storageKey;
    w.storage.files.set(key, pdf("tampered"));
    expect(await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }))).toBe("DOCUMENT_INTEGRITY_FAILED");
    w.storage.files.delete(key);
    expect(await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }))).toBe("DOCUMENT_INTEGRITY_FAILED");
  });
  it("a storage outage on download is a safe 503-type failure", async () => {
    const s = await w.biddingScenario();
    const dto = await up(s.broker.userId, s.tenderId);
    w.storage.failGet = true;
    expect(await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }))).toBe("DOCUMENT_STORAGE_UNAVAILABLE");
  });
});

describe("metadata updates", () => {
  it("only the description changes (sanitized, length-limited); authorized writers only; the file is untouched", async () => {
    const s = await w.biddingScenario();
    const dto = await up(s.broker.userId, s.tenderId);
    const before = [...w.documents.rows.values()][0]!.toProps();
    const updated = await w.useCase.updateDescription({ actingUserId: s.broker.userId, documentId: dto.documentId, description: "Revised\u0007 text" });
    expect(updated.description).toBe("Revised text");
    const after = [...w.documents.rows.values()][0]!.toProps();
    expect({ ...after, description: null }).toEqual({ ...before, description: null });
    expect(await outcome(() => w.useCase.updateDescription({ actingUserId: s.broker.userId, documentId: dto.documentId, description: "x".repeat(501) }))).toBe("INVALID_PROCUREMENT_DOCUMENT");
    expect(await outcome(() => w.useCase.updateDescription({ actingUserId: s.broker.userId, documentId: dto.documentId, description: 5 }))).toBe("INVALID_PROCUREMENT_DOCUMENT");
    expect((await w.useCase.updateDescription({ actingUserId: s.broker.userId, documentId: dto.documentId, description: "   " })).description).toBeNull();
    const stranger = await w.user("Procurement Broker");
    expect(await outcome(() => w.useCase.updateDescription({ actingUserId: stranger.userId, documentId: dto.documentId, description: "hack" }))).toBe("DOCUMENT_NOT_FOUND");
    expect(await outcome(() => w.useCase.updateDescription({ actingUserId: s.supplierUser.userId, documentId: dto.documentId, description: "hack" }))).toBe("UNAUTHORIZED_ACCESS");
  });
});

describe("versioning and historical preservation", () => {
  it("a new version is a NEW record and NEW bytes; version 1 stays downloadable and unchanged", async () => {
    const s = await w.biddingScenario();
    const v1 = await up(s.broker.userId, s.tenderId, "spec.pdf", pdf("one"));
    const v2 = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v1.documentId, filename: "spec-final.pdf", declaredMimeType: null, bytes: pdf("two") });
    expect(v2).toMatchObject({ version: 2, seriesId: v1.seriesId, isCurrent: true, versionCount: 2, category: "specification", entityId: s.tenderId });
    expect(w.storage.files.size).toBe(2);
    expect(Buffer.from((await w.useCase.download({ actingUserId: s.broker.userId, documentId: v1.documentId })).bytes).toString()).toContain("one");
    expect(Buffer.from((await w.useCase.download({ actingUserId: s.broker.userId, documentId: v2.documentId })).bytes).toString()).toContain("two");
    const listed = (await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId })).documents;
    expect(listed.map((d) => [d.version, d.versionCount])).toEqual([[2, 2]]);
    const history = (await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId, includeHistory: true })).documents;
    expect(history.map((d) => [d.version, d.isCurrent])).toEqual([[1, false], [2, true]]);
    const detail = await w.useCase.get({ actingUserId: s.broker.userId, documentId: v1.documentId });
    expect(detail.versions.map((d) => d.version)).toEqual([1, 2]);
  });
  it("a bid document replaced before the deadline keeps the submitted original (never silently overwritten)", async () => {
    const s = await w.biddingScenario();
    const first = await w.useCase.upload({ actingUserId: s.supplierUser.userId, entityType: "bid", entityId: s.bid.bidId, category: "technical_proposal", filename: "tech.pdf", declaredMimeType: null, bytes: pdf("first") });
    const second = await w.useCase.uploadNewVersion({ actingUserId: s.supplierUser.userId, documentId: first.documentId, filename: "tech2.pdf", declaredMimeType: null, bytes: pdf("second") });
    expect(second.version).toBe(2);
    expect([...w.documents.rows.values()].filter((d) => d.entityType === "bid").length).toBe(2);
    expect(w.storage.files.size).toBe(2);
  });
  it("soft delete hides the whole series but keeps records AND stored bytes (retention policy is open)", async () => {
    const s = await w.biddingScenario();
    const { makeTender } = await import("../support/fixtures");
    const draft = await w.tenders.create(makeTender({ brokerId: s.broker.userId }));
    const v1 = await up(s.broker.userId, draft.tenderId);
    const v2 = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v1.documentId, filename: "b.pdf", declaredMimeType: null, bytes: pdf("b") });
    await w.useCase.delete({ actingUserId: s.broker.userId, documentId: v2.documentId });
    expect((await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: draft.tenderId })).documents).toEqual([]);
    expect(await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: v1.documentId }))).toBe("DOCUMENT_NOT_FOUND");
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId }))).toBe("DOCUMENT_NOT_FOUND");
    expect([...w.documents.rows.values()].every((d) => d.isDeleted && d.toProps().deletedBy === s.broker.userId)).toBe(true);
    expect(w.storage.files.size).toBe(2);
  });
  it("two requests that both read the same latest version: exactly one wins, the loser is told to retry and its bytes are removed", async () => {
    const s = await w.biddingScenario();
    const v1 = await up(s.broker.userId, s.tenderId);
    const stale = await w.documents.findBySeries(v1.seriesId); // both requests saw only version 1
    w.documents.findBySeries = async () => stale;
    const results = await Promise.allSettled([1, 2].map((i) => w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v1.documentId, filename: `r${i}.pdf`, declaredMimeType: null, bytes: pdf(`r${i}`) })));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect(((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason as { code: string }).code).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(w.documents.rows.size).toBe(2);
    expect(w.storage.files.size).toBe(2);
  });
});

describe("storage failures and partial uploads leave nothing behind", () => {
  it("bytes cannot be written: no record, no file", async () => {
    const s = await w.biddingScenario();
    w.storage.failPut = true;
    expect(await outcome(() => up(s.broker.userId, s.tenderId))).toBe("DOCUMENT_STORAGE_UNAVAILABLE");
    expect(w.documents.rows.size).toBe(0);
    expect(w.storage.files.size).toBe(0);
  });
  it("the record cannot be saved after the bytes were written: the bytes are removed again", async () => {
    const s = await w.biddingScenario();
    w.documents.failNextCreate = true;
    expect(await outcome(() => up(s.broker.userId, s.tenderId))).toMatch(/ERR:|INTERNAL|DATABASE/);
    expect(w.documents.rows.size).toBe(0);
    expect(w.storage.files.size).toBe(0);
    expect(w.orphans).toEqual([]);
  });
  it("if that cleanup ALSO fails the orphan is reported (an unreferenced private file; no record points at it)", async () => {
    const s = await w.biddingScenario();
    w.documents.failNextCreate = true;
    w.storage.failDelete = true;
    await outcome(() => up(s.broker.userId, s.tenderId));
    expect(w.documents.rows.size).toBe(0);
    expect(w.storage.files.size).toBe(1);
    expect(w.orphans.length).toBe(1);
  });
  it("a rejected file (type, size, content) writes nothing", async () => {
    const s = await w.biddingScenario();
    expect(await outcome(() => up(s.broker.userId, s.tenderId, "a.exe", pdf()))).toBe("FILE_TYPE_NOT_ALLOWED");
    expect(await outcome(() => up(s.broker.userId, s.tenderId, "a.pdf", new Uint8Array(0)))).toBe("FILE_EMPTY");
    expect(await outcome(() => up(s.broker.userId, s.tenderId, "a.csv", new Uint8Array(2 * 1024 * 1024 + 1).fill(97)))).toBe("FILE_TOO_LARGE");
    expect(await outcome(() => up(s.broker.userId, s.tenderId, "a.pdf", csv()))).toBe("FILE_CONTENT_MISMATCH");
    expect(w.documents.rows.size + w.storage.files.size).toBe(0);
  });
  it("an unauthorized upload is refused BEFORE anything is stored", async () => {
    const s = await w.biddingScenario();
    const stranger = await w.user("Procurement Broker");
    await outcome(() => up(stranger.userId, s.tenderId));
    expect(w.documents.rows.size + w.storage.files.size).toBe(0);
    expect(w.audit.some((e) => e.event === "refused")).toBe(true);
  });
});

describe("PROCUREMENT INTEGRITY: documents never change procurement state", () => {
  it("successful and failed document operations leave tender, bid and notifications exactly as they were", async () => {
    const s = await w.biddingScenario();
    const snapshot = async () => JSON.stringify([(await w.tenders.findById(s.tenderId))!.toJSON(), (await w.bids.findById(s.bid.bidId))!.toJSON(), w.workflowEvents.all().length]);
    const before = await snapshot();
    await up(s.broker.userId, s.tenderId);
    await w.useCase.upload({ actingUserId: s.supplierUser.userId, entityType: "bid", entityId: s.bid.bidId, category: "attachment", filename: "a.pdf", declaredMimeType: null, bytes: pdf() });
    w.storage.failPut = true;
    await outcome(() => up(s.broker.userId, s.tenderId));
    w.storage.failPut = false;
    await outcome(() => up(s.supplierUser.userId, s.tenderId));
    expect(await snapshot()).toBe(before);
  });
  it("document uploads do not reopen a closed tender or let a bid change after the deadline", async () => {
    const s = await w.biddingScenario();
    await w.tenders.updateStatus(s.tenderId, "Closed");
    expect(await outcome(() => up(s.broker.userId, s.tenderId))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect((await w.tenders.findById(s.tenderId))!.status).toBe("Closed");
    expect(await outcome(() => w.useCase.upload({ actingUserId: s.supplierUser.userId, entityType: "bid", entityId: s.bid.bidId, category: "attachment", filename: "a.pdf", declaredMimeType: null, bytes: pdf() }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect((await w.bids.findById(s.bid.bidId))!.status).toBe("Submitted");
  });
});

describe("AI decision support cannot reach documents (structural)", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") || p.endsWith(".tsx") ? [p] : []; });
  it("nothing under the AI modules imports the document entity, repository, storage or use cases", () => {
    const aiFiles = ["src/usecases/ai", "src/infrastructure/ai", "src/interfaces/services"].flatMap((d) => { try { return files(path.join(process.cwd(), d)); } catch { return []; } })
      .filter((f) => /\/ai\//i.test(f) || /AI[A-Za-z]*(Service|Interface|Provider)/.test(path.basename(f)) || /Ollama/.test(path.basename(f)));
    expect(aiFiles.length).toBeGreaterThan(0);
    // Stage 16 (deliberate, user-requested): the AI may READ the text of files attached to a bid, through exactly two modules:
    // bidDocumentTexts.ts (read-only: findByEntity + get) and the use case that hands that text to the model as untrusted sources.
    // Nothing else under the AI modules may touch documents, and neither may upload, change or delete one or use the access/management classes.
    const ALLOWED = ["src/usecases/ai/bidDocumentTexts.ts", "src/usecases/ai/AIDecisionSupportUseCase.ts"];
    for (const f of aiFiles) {
      const rel = path.relative(process.cwd(), f);
      const text = readFileSync(f, "utf8");
      if (!ALLOWED.includes(rel)) expect(text, f).not.toMatch(/ProcurementDocument|DocumentStorage|DocumentRepository|usecases\/document|DocumentManagement|DocumentAccessPolicy/);
      else expect(text, f).not.toMatch(/DocumentManagement|DocumentAccessPolicy|markDeleted|updateDescription/);
      if (rel.endsWith("bidDocumentTexts.ts")) expect(text, f).not.toMatch(/\.put\(|\.delete\(|\.create\(|\.update/); // read-only
    }
    const bidReader = readFileSync(path.join(process.cwd(), "src/usecases/ai/bidDocumentTexts.ts"), "utf8");
    expect(bidReader).toMatch(/findByEntity\("bid"/);
    expect(bidReader).not.toMatch(/findByEntity\("(tender|supplier|evaluation|award|contract|milestone)"/);
  });
  it("no document module imports an AI module (documents are never sent to a model)", () => {
    for (const f of files(path.join(process.cwd(), "src/usecases/document"))) expect(readFileSync(f, "utf8"), f).not.toMatch(/usecases\/ai|infrastructure\/ai|Ollama|AIService/);
  });
});
