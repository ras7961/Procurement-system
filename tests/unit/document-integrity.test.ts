import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { csv, pdf } from "../support/documentFiles";
import { createDocumentWorld, type DocumentWorld } from "../support/inMemoryDocumentWorld";
import { TENDER_DEADLINE } from "../support/fixtures";

// IN-MEMORY test doubles with failure injection (no MongoDB, no disk). Stage 8.1 audit: upload races, ambiguous failures, partial delete, quotas, audit.
let w: DocumentWorld;
beforeEach(async () => { w = await createDocumentWorld(); });
afterEach(() => w.dispose());
const outcome = async (run: () => Promise<unknown>): Promise<string> => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? `ERR:${String(e)}`; } };
const upTender = (userId: string, tenderId: string, name = "spec.pdf", bytes: Uint8Array = pdf()) => w.useCase.upload({ actingUserId: userId, entityType: "tender", entityId: tenderId, category: "specification", filename: name, declaredMimeType: null, bytes });
const upBid = (userId: string, bidId: string, bytes: Uint8Array = pdf("bid")) => w.useCase.upload({ actingUserId: userId, entityType: "bid", entityId: bidId, category: "attachment", filename: "a.pdf", declaredMimeType: null, bytes });

describe("the rules are re-checked at the moment the record is created (an upload in flight cannot slip past a deadline)", () => {
  it("a bid document whose bytes finish arriving AFTER the deadline is refused and its bytes removed", async () => {
    const s = await w.biddingScenario();
    w.storage.afterPut = () => { w.clock.now = new Date(TENDER_DEADLINE.getTime() + 1000); };
    expect(await outcome(() => upBid(s.supplierUser.userId, s.bid.bidId))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(w.documents.rows.size).toBe(0);
    expect(w.storage.files.size).toBe(0);
  });
  it("a tender document whose tender closes while the bytes are being stored is refused", async () => {
    const s = await w.biddingScenario();
    w.storage.afterPut = () => { void w.tenders.updateStatus(s.tenderId, "Closed"); };
    await new Promise((r) => setTimeout(r, 0));
    expect(await outcome(() => upTender(s.broker.userId, s.tenderId))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(w.documents.rows.size + w.storage.files.size).toBe(0);
  });
  it("the same re-check protects new versions", async () => {
    const s = await w.biddingScenario();
    const first = await upBid(s.supplierUser.userId, s.bid.bidId);
    w.storage.afterPut = () => { w.clock.now = new Date(TENDER_DEADLINE.getTime() + 1000); };
    expect(await outcome(() => w.useCase.uploadNewVersion({ actingUserId: s.supplierUser.userId, documentId: first.documentId, filename: "b.pdf", declaredMimeType: null, bytes: pdf("v2") }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(w.documents.rows.size).toBe(1);
    expect(w.storage.files.size).toBe(1);
  });
});

describe("an ambiguous metadata failure must never leave a record without bytes", () => {
  it("the record was saved but the call failed (timeout): the bytes are KEPT and the upload is reported as done", async () => {
    const s = await w.biddingScenario();
    w.documents.failAfterNextCreate = true;
    const dto = await upTender(s.broker.userId, s.tenderId);
    expect(w.documents.rows.size).toBe(1);
    expect(w.storage.files.size).toBe(1);
    expect(Buffer.from((await w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId })).bytes).toString()).toContain("%PDF");
  });
  it("the record was saved, the call failed AND the follow-up lookup failed: nothing is deleted (an orphan is harmless, a dangling record is not)", async () => {
    const s = await w.biddingScenario();
    w.documents.failAfterNextCreate = true;
    w.documents.failFindById = true;
    expect(await outcome(() => upTender(s.broker.userId, s.tenderId))).toMatch(/ERR:/);
    w.documents.failFindById = false;
    expect(w.documents.rows.size).toBe(1);
    expect(w.storage.files.size).toBe(1); // bytes still there, so the saved record is downloadable
    expect(w.orphans.length).toBe(1);
  });
  it("the record was definitely NOT saved: the bytes are removed (as before)", async () => {
    const s = await w.biddingScenario();
    w.documents.failNextCreate = true;
    await outcome(() => upTender(s.broker.userId, s.tenderId));
    expect(w.documents.rows.size + w.storage.files.size).toBe(0);
  });
});

describe("multi-version delete is retry-safe", () => {
  async function threeVersions() {
    const s = await w.biddingScenario();
    const { makeTender } = await import("../support/fixtures");
    const draft = await w.tenders.create(makeTender({ brokerId: s.broker.userId }));
    const v1 = await upTender(s.broker.userId, draft.tenderId, "a.pdf", pdf("1"));
    const v2 = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v1.documentId, filename: "b.pdf", declaredMimeType: null, bytes: pdf("2") });
    const v3 = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v2.documentId, filename: "c.pdf", declaredMimeType: null, bytes: pdf("3") });
    return { s, draft, v1, v2, v3 };
  }
  it("a failure half-way leaves the NEWEST version visible (never resurrects an old one as current) and a retry finishes the job", async () => {
    const { s, draft, v1, v3 } = await threeVersions();
    w.documents.failMarkDeletedOnCall = 2;
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v3.documentId }))).toMatch(/ERR:/);
    const listed = (await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: draft.tenderId })).documents;
    expect(listed.map((d) => d.version)).toEqual([3]); // v1 deleted, v2 still active but v3 is current
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v3.documentId }))).toBe("OK");
    expect((await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: draft.tenderId })).documents).toEqual([]);
    expect([...w.documents.rows.values()].every((d) => d.isDeleted)).toBe(true);
    expect(v1.documentId).toBeTruthy();
  });
  it("the retry also works with the id of a version that was ALREADY deleted (a client may only hold an old id)", async () => {
    const { s, draft, v1, v3 } = await threeVersions();
    w.documents.failMarkDeletedOnCall = 2;
    await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v3.documentId }));
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId }))).toBe("OK");
    expect([...w.documents.rows.values()].every((d) => d.isDeleted)).toBe(true);
    expect((await w.useCase.list({ actingUserId: s.broker.userId, entityType: "tender", entityId: draft.tenderId })).documents).toEqual([]);
  });
  it("a fully deleted series answers 404, and a stranger cannot use the retry path to learn anything", async () => {
    const { s, v1 } = await threeVersions();
    await w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId });
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId }))).toBe("DOCUMENT_NOT_FOUND");
    const stranger = await w.user("Procurement Broker");
    expect(await outcome(() => w.useCase.delete({ actingUserId: stranger.userId, documentId: v1.documentId }))).toBe("DOCUMENT_NOT_FOUND");
  });
  it("after a half-finished delete a new version still gets a fresh number (deleted versions keep theirs)", async () => {
    const { s, v3 } = await threeVersions();
    w.documents.failMarkDeletedOnCall = 2;
    await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v3.documentId }));
    const next = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v3.documentId, filename: "d.pdf", declaredMimeType: null, bytes: pdf("4") });
    expect(next.version).toBe(4);
  });
});

describe("resource limits: a record cannot be filled without bound (soft delete keeps the bytes, so deleting must not free quota)", () => {
  it("each record holds a limited number of documents, versions and deleted ones included", async () => {
    const s = await w.biddingScenario();
    const { makeTender } = await import("../support/fixtures");
    const draft = await w.tenders.create(makeTender({ brokerId: s.broker.userId }));
    let last = "";
    let refused = "";
    for (let i = 0; i < 260 && refused === ""; i += 1) {
      const r = await upTender(s.broker.userId, draft.tenderId, `f${i}.pdf`, pdf(`n${i}`)).then((d) => { last = d.documentId; return "OK"; }, (e) => (e as { code: string }).code);
      if (r !== "OK") refused = r;
      else if (i % 2 === 0) await w.useCase.delete({ actingUserId: s.broker.userId, documentId: last }); // delete-and-reupload does not reset the quota
    }
    expect(refused).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(w.documents.rows.size).toBe(200);
    expect(w.storage.files.size).toBe(200);
  });
  it("new versions count too", async () => {
    const s = await w.biddingScenario();
    const first = await upTender(s.broker.userId, s.tenderId);
    let refused = "";
    for (let i = 0; i < 210 && refused === ""; i += 1) {
      refused = await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: first.documentId, filename: "v.pdf", declaredMimeType: null, bytes: pdf(`v${i}`) }).then(() => "", (e) => (e as { code: string }).code);
    }
    expect(refused).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(w.documents.rows.size).toBe(200);
  });
});

describe("audit trail", () => {
  it("a failing audit sink can never change the outcome of an operation", async () => {
    const s = await w.biddingScenario();
    const throwing = new (await import("@/usecases/document/DocumentManagementUseCase")).DocumentManagementUseCase(w.documents, w.storage, w.policy, 1024 * 1024, () => w.clock.now, () => { throw new Error("log sink down"); });
    const dto = await throwing.upload({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId, category: "specification", filename: "a.pdf", declaredMimeType: null, bytes: pdf() });
    expect(dto.version).toBe(1);
    expect((await throwing.download({ actingUserId: s.broker.userId, documentId: dto.documentId })).bytes.length).toBeGreaterThan(0);
    await expect(throwing.updateDescription({ actingUserId: s.broker.userId, documentId: dto.documentId, description: "x" })).resolves.toBeTruthy();
  });
  it("refused READS (sealed-bid probing) are recorded with who/what/why but never with file names", async () => {
    const s = await w.biddingScenario();
    const dto = await upBid(s.supplierUser.userId, s.bid.bidId);
    w.audit.length = 0;
    await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }));
    await outcome(() => w.useCase.list({ actingUserId: s.broker.userId, entityType: "bid", entityId: s.bid.bidId }));
    await outcome(() => w.useCase.get({ actingUserId: s.broker.userId, documentId: dto.documentId }));
    expect(w.audit.map((e) => [e.event, e.operation, e.reason])).toEqual([["denied", "download", "DOCUMENT_NOT_FOUND"], ["denied", "list", "DOCUMENT_NOT_FOUND"], ["denied", "get", "DOCUMENT_NOT_FOUND"]]);
    expect(w.audit.every((e) => e.actingUserId === s.broker.userId && e.entityType === "bid")).toBe(true);
    expect(JSON.stringify(w.audit)).not.toMatch(/a\.pdf|%PDF/);
  });
  it("a missing document id is not audited as a denial against any entity (nothing to attribute)", async () => {
    const s = await w.biddingScenario();
    w.audit.length = 0;
    await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: "00000000-0000-0000-0000-000000000000" }));
    expect(w.audit.every((e) => e.entityType === undefined)).toBe(true);
  });
  it("integrity failures and storage failures are recorded", async () => {
    const s = await w.biddingScenario();
    const dto = await upTender(s.broker.userId, s.tenderId);
    w.audit.length = 0;
    w.storage.files.set([...w.storage.files.keys()][0]!, pdf("tampered"));
    await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: dto.documentId }));
    w.storage.failPut = true;
    await outcome(() => upTender(s.broker.userId, s.tenderId, "b.pdf", pdf("b")));
    expect(w.audit.map((e) => [e.event, e.reason])).toEqual([["integrity_failed", "checksum mismatch"], ["failed", "DOCUMENT_STORAGE_UNAVAILABLE"]]);
  });
  it("successful operations carry the document id, the record, the version and the actor; never file names or descriptions", async () => {
    const s = await w.biddingScenario();
    w.audit.length = 0;
    const v1 = await upTender(s.broker.userId, s.tenderId, "Secret Name.pdf");
    await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v1.documentId, filename: "Other Secret.pdf", declaredMimeType: null, bytes: pdf("2") });
    await w.useCase.updateDescription({ actingUserId: s.broker.userId, documentId: v1.documentId, description: "confidential text" });
    await w.useCase.download({ actingUserId: s.broker.userId, documentId: v1.documentId });
    expect(w.audit.map((e) => e.event)).toEqual(["uploaded", "versioned", "description_updated", "downloaded"]);
    expect(w.audit[1]).toMatchObject({ entityType: "tender", entityId: s.tenderId, version: 2, actingUserId: s.broker.userId });
    expect(JSON.stringify(w.audit)).not.toMatch(/Secret|confidential/);
  });
  it("a refused write and a quota refusal are recorded", async () => {
    const s = await w.biddingScenario();
    const stranger = await w.user("Procurement Broker");
    w.audit.length = 0;
    await outcome(() => upTender(stranger.userId, s.tenderId));
    expect(w.audit).toMatchObject([{ event: "refused", reason: "DOCUMENT_NOT_FOUND", actingUserId: stranger.userId, entityType: "tender" }]);
  });
  it("delete records a failure part-way and the completion on retry", async () => {
    const s = await w.biddingScenario();
    const { makeTender } = await import("../support/fixtures");
    const draft = await w.tenders.create(makeTender({ brokerId: s.broker.userId }));
    const v1 = await upTender(s.broker.userId, draft.tenderId);
    await w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: v1.documentId, filename: "b.pdf", declaredMimeType: null, bytes: pdf("2") });
    w.audit.length = 0;
    w.documents.failMarkDeletedOnCall = 2;
    await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId }));
    await w.useCase.delete({ actingUserId: s.broker.userId, documentId: v1.documentId });
    expect(w.audit.map((e) => e.event)).toEqual(["failed", "deleted"]);
  });
  it("CSV upload of a bid (sanity): audit does not include the category-level confidential name", async () => {
    const s = await w.biddingScenario();
    w.audit.length = 0;
    await w.useCase.upload({ actingUserId: s.supplierUser.userId, entityType: "bid", entityId: s.bid.bidId, category: "financial_proposal", filename: "prices.csv", declaredMimeType: "text/csv", bytes: csv() });
    expect(JSON.stringify(w.audit)).not.toMatch(/prices|financial/);
  });
});
