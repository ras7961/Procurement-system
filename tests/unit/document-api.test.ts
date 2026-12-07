import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/documents/[id]/route";
import { GET as contentRoute } from "@/app/api/documents/[id]/content/route";
import { POST as versionRoute } from "@/app/api/documents/[id]/versions/route";
import { GET as listRoute, POST as uploadRoute } from "@/app/api/documents/route";
import { contentDisposition } from "@/controllers/DocumentController";
import { csv, docx, pdf } from "../support/documentFiles";
import { createDocumentWorld, MAX_TEST_BYTES, type DocumentWorld } from "../support/inMemoryDocumentWorld";

// IN-MEMORY test doubles (no MongoDB, no disk) behind the REAL routes, controller, authentication, authorization and use cases.
let w: DocumentWorld;
beforeEach(async () => { w = await createDocumentWorld(); });
afterEach(() => w.dispose());
const q = (o: Record<string, string>) => `?${new URLSearchParams(o).toString()}`;
const uploadQ = (s: { tenderId: string }, extra: Record<string, string> = {}) => q({ entityType: "tender", entityId: s.tenderId, category: "specification", filename: "spec.pdf", ...extra });

describe("authentication and request hygiene", () => {
  it("every route refuses an unauthenticated caller (401) and never reaches the use case", async () => {
    const s = await w.biddingScenario();
    for (const r of [
      () => w.call(listRoute, null, "GET", `/api/documents${q({ entityType: "tender", entityId: s.tenderId })}`),
      () => w.call(uploadRoute, null, "POST", `/api/documents${uploadQ(s)}`, {}, pdf(), { "Content-Type": "application/pdf" }),
      () => w.call(getRoute, null, "GET", "/api/documents/x", { id: "x" }),
      () => w.call(contentRoute, null, "GET", "/api/documents/x/content", { id: "x" }),
      () => w.call(deleteRoute, null, "DELETE", "/api/documents/x", { id: "x" }),
      () => w.call(patchRoute, null, "PATCH", "/api/documents/x", { id: "x" }, { description: "x" }),
      () => w.call(versionRoute, null, "POST", "/api/documents/x/versions?filename=a.pdf", { id: "x" }, pdf()),
    ]) expect((await r()).status).toBe(401);
    expect(w.documents.rows.size).toBe(0);
  });
  it("state-changing calls from a foreign origin are refused", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const res = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s)}`, {}, pdf(), { Origin: "https://evil.example", "Content-Type": "application/pdf" });
    expect(res.status).toBe(403);
    expect(w.documents.rows.size).toBe(0);
  });
  it("rejects fields a client must never control: owner, status, storage key, checksum, mime type, timestamps, unknown params", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    for (const field of ["uploadedBy", "status", "storageKey", "sha256", "mimeType", "uploadedAt", "version", "role", "tenderId", "accessClassification"]) {
      const res = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s, { [field]: "x" })}`, {}, pdf(), { "Content-Type": "application/pdf" });
      expect(res.status, field).toBe(400);
    }
    expect(w.documents.rows.size).toBe(0);
    const patch = await w.call(patchRoute, broker, "PATCH", "/api/documents/x", { id: "x" }, { description: "x", status: "Deleted" });
    expect(patch.status).toBe(400);
  });
  it("validates the query (entity type, category, missing filename)", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    for (const bad of [{ entityType: "invoice" }, { category: "financial_proposal" }, { filename: "" }, { entityId: "a b" }] as Array<Record<string, string>>) {
      const res = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s, bad)}`, {}, pdf(), { "Content-Type": "application/pdf" });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });
});

describe("upload size limit is enforced while reading, not after", () => {
  it("a declared Content-Length over the limit is refused with 413 before the body is read", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const res = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s, { filename: "big.csv" })}`, {}, new Uint8Array(10), { "Content-Type": "text/csv", "Content-Length": String(MAX_TEST_BYTES + 1) });
    expect(res.status).toBe(413);
    expect(res.json.error.code).toBe("FILE_TOO_LARGE");
  });
  it("a body without an honest Content-Length is cut off at the limit (413)", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const chunks = (function* () { for (let i = 0; i < 20; i += 1) yield new Uint8Array(100 * 1024).fill(97); })();
    const stream = new ReadableStream<Uint8Array>({ pull(c) { const n = chunks.next(); if (n.done) c.close(); else c.enqueue(n.value); } });
    const res = await uploadRoute(new Request(`https://procurement.example.org/api/documents${uploadQ(s, { filename: "big.csv" })}`, { method: "POST", headers: { Origin: "https://procurement.example.org", Cookie: broker.cookie, "Content-Type": "text/csv" }, body: stream, duplex: "half" } as RequestInit));
    expect(res.status).toBe(413);
    expect(w.documents.rows.size).toBe(0);
  });
  it("an unauthorized caller is refused before the body is even read", async () => {
    const s = await w.biddingScenario();
    const stranger = await w.login("Procurement Broker");
    let read = false;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { read = true; c.close(); } }, { highWaterMark: 0 });
    const res = await uploadRoute(new Request(`https://procurement.example.org/api/documents${uploadQ(s)}`, { method: "POST", headers: { Origin: "https://procurement.example.org", Cookie: stranger.cookie, "Content-Type": "application/pdf" }, body: stream, duplex: "half" } as RequestInit));
    expect(res.status).toBe(404);
    expect(read).toBe(false);
  });
  it("an empty body is a 400, an exe renamed to .pdf is a 422, a bad type is a 415", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    expect((await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s)}`, {}, undefined, { "Content-Type": "application/pdf" })).status).toBe(400);
    expect((await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s)}`, {}, new TextEncoder().encode("MZ.."), { "Content-Type": "application/pdf" })).status).toBe(422);
    expect((await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s, { filename: "run.exe" })}`, {}, pdf(), { "Content-Type": "application/pdf" })).status).toBe(415);
  });
});

describe("full cycle through the routes, and what the responses reveal", () => {
  it("upload -> list -> metadata -> download -> new version -> describe -> delete", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const up = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s, { description: "Specification" })}`, {}, pdf("route"), { "Content-Type": "application/pdf" });
    expect(up.status).toBe(201);
    const id = up.json.data.document.documentId as string;
    const listed = await w.call(listRoute, broker, "GET", `/api/documents${q({ entityType: "tender", entityId: s.tenderId })}`);
    expect(listed.json.data.documents.map((d: { documentId: string }) => d.documentId)).toEqual([id]);
    const meta = await w.call(getRoute, broker, "GET", `/api/documents/${id}`, { id });
    expect(meta.json.data.versions).toHaveLength(1);
    const dl = await w.call(contentRoute, broker, "GET", `/api/documents/${id}/content`, { id });
    expect(dl.status).toBe(200);
    expect(Buffer.from(dl.raw).toString()).toContain("route");
    const v2 = await w.call(versionRoute, broker, "POST", `/api/documents/${id}/versions?filename=spec2.pdf`, { id }, pdf("v2"), { "Content-Type": "application/pdf" });
    expect(v2.status).toBe(201);
    expect(v2.json.data.document.version).toBe(2);
    const patch = await w.call(patchRoute, broker, "PATCH", `/api/documents/${id}`, { id }, { description: "Final" });
    expect(patch.json.data.document.description).toBe("Final");
    const history = await w.call(listRoute, broker, "GET", `/api/documents${q({ entityType: "tender", entityId: s.tenderId, includeHistory: "true" })}`);
    expect(history.json.data.documents).toHaveLength(2);
    const { makeTender } = await import("../support/fixtures");
    const draft = await w.tenders.create(makeTender({ brokerId: s.broker.userId }));
    const d = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ({ tenderId: draft.tenderId })}`, {}, pdf("draft"), { "Content-Type": "application/pdf" });
    const del = await w.call(deleteRoute, broker, "DELETE", `/api/documents/${d.json.data.document.documentId}`, { id: d.json.data.document.documentId });
    expect(del.status).toBe(200);
    expect((await w.call(getRoute, broker, "GET", `/api/documents/${d.json.data.document.documentId}`, { id: d.json.data.document.documentId })).status).toBe(404);
  });
  it("no response ever contains a storage key, a storage path or an uploader id", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const up = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s)}`, {}, pdf(), { "Content-Type": "application/pdf" });
    const id = up.json.data.document.documentId as string;
    const key = [...w.documents.rows.values()][0]!.storageKey;
    const bodies = [up.json, (await w.call(listRoute, broker, "GET", `/api/documents${q({ entityType: "tender", entityId: s.tenderId })}`)).json, (await w.call(getRoute, broker, "GET", `/api/documents/${id}`, { id })).json];
    for (const b of bodies) {
      const text = JSON.stringify(b);
      expect(text).not.toContain(key);
      expect(text).not.toMatch(/storageKey|storage\/|\/tmp|uploadedBy"|\\\\/);
      expect(text).not.toContain(s.broker.userId);
    }
  });
  it("download headers: attachment, no sniffing, no caching, sandboxed, exact length, stored (server-decided) type", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const up = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s, { filename: "Prices.csv" })}`, {}, csv(), { "Content-Type": "text/plain" });
    const id = up.json.data.document.documentId as string;
    const dl = await w.call(contentRoute, broker, "GET", `/api/documents/${id}/content`, { id });
    expect(dl.headers.get("content-type")).toBe("text/csv"); // decided from the content/extension, not from the browser's text/plain
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment; filename="Prices.csv"; filename\*=UTF-8''Prices\.csv$/);
    expect(dl.headers.get("x-content-type-options")).toBe("nosniff");
    expect(dl.headers.get("cache-control")).toMatch(/no-store/);
    expect(dl.headers.get("content-security-policy")).toContain("sandbox");
    expect(dl.headers.get("content-length")).toBe(String(csv().length));
    expect(dl.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });
  it("Content-Disposition is safe for quotes, newlines, non-ASCII and header-injection names", () => {
    for (const name of ['a"b.pdf', "line\r\nSet-Cookie: x=1.pdf", "ملف عربي.pdf", "résumé (final) *draft*.pdf", "x;y.pdf"]) {
      const value = contentDisposition(name);
      expect(value).not.toMatch(/[\r\n]/);
      expect(value.match(/"/g)?.length).toBe(2);
      expect(value).toMatch(/^attachment; filename="[A-Za-z0-9._ -]*"; filename\*=UTF-8''[A-Za-z0-9._%-]*$/);
    }
    expect(contentDisposition("résumé.pdf")).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9.pdf");
  });
});

describe("authorization through the routes", () => {
  it("a document id from someone else's scope answers exactly like an id that does not exist", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const up = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s)}`, {}, pdf(), { "Content-Type": "application/pdf" });
    const id = up.json.data.document.documentId as string;
    const stranger = await w.login("Procurement Broker");
    const real = await w.call(getRoute, stranger, "GET", `/api/documents/${id}`, { id });
    const fake = await w.call(getRoute, stranger, "GET", "/api/documents/00000000-0000-0000-0000-000000000000", { id: "00000000-0000-0000-0000-000000000000" });
    expect([real.status, real.json.error.code, real.json.error.message]).toEqual([fake.status, fake.json.error.code, fake.json.error.message]);
    for (const [h, m, extra] of [[contentRoute, "GET", "/content"], [deleteRoute, "DELETE", ""]] as const) {
      expect((await w.call(h, stranger, m, `/api/documents/${id}${extra}`, { id })).status).toBe(404);
    }
    expect((await w.call(listRoute, stranger, "GET", `/api/documents${q({ entityType: "tender", entityId: s.tenderId })}`)).status).toBe(404);
  });
  it("sealed bid documents are 404 for staff through the download route before closure, 200 after", async () => {
    const s = await w.biddingScenario();
    const supplier = await w.loginUser(s.supplierUser.userId, s.supplierUser.email);
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const up = await w.call(uploadRoute, supplier, "POST", `/api/documents${q({ entityType: "bid", entityId: s.bid.bidId, category: "financial_proposal", filename: "prices.csv" })}`, {}, csv("item,price\nx,1\n"), { "Content-Type": "text/csv" });
    expect(up.status).toBe(201);
    const id = up.json.data.document.documentId as string;
    expect((await w.call(contentRoute, broker, "GET", `/api/documents/${id}/content`, { id })).status).toBe(404);
    expect((await w.call(contentRoute, supplier, "GET", `/api/documents/${id}/content`, { id })).status).toBe(200);
    await w.tenders.updateStatus(s.tenderId, "Closed");
    expect((await w.call(contentRoute, broker, "GET", `/api/documents/${id}/content`, { id })).status).toBe(200);
  });
  it("a Supplier cannot upload tender documents (403) and a docx works end to end", async () => {
    const s = await w.biddingScenario();
    const supplier = await w.loginUser(s.supplierUser.userId, s.supplierUser.email);
    expect((await w.call(uploadRoute, supplier, "POST", `/api/documents${uploadQ(s)}`, {}, pdf(), { "Content-Type": "application/pdf" })).status).toBe(403);
    const own = await w.call(uploadRoute, supplier, "POST", `/api/documents${q({ entityType: "supplier", entityId: s.supplier.supplierId, category: "business_registration", filename: "licence.docx" })}`, {}, docx(), { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    expect(own.status).toBe(201);
  });
});

describe("storage outage", () => {
  it("answers 503 and creates nothing; the rest of the API keeps working", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    w.storage.failPut = true;
    const res = await w.call(uploadRoute, broker, "POST", `/api/documents${uploadQ(s)}`, {}, pdf(), { "Content-Type": "application/pdf" });
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.json)).not.toMatch(/Error:|\/home|at /);
    expect(w.documents.rows.size).toBe(0);
    expect((await w.call(listRoute, broker, "GET", `/api/documents${q({ entityType: "tender", entityId: s.tenderId })}`)).status).toBe(200);
  });
});
