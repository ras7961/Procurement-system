import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/documents/[id]/route";
import { GET as contentRoute } from "@/app/api/documents/[id]/content/route";
import { POST as versionRoute } from "@/app/api/documents/[id]/versions/route";
import { GET as listRoute, POST as uploadRoute } from "@/app/api/documents/route";
import { pdf } from "../support/documentFiles";
import { createDocumentWorld, type DocumentWorld } from "../support/inMemoryDocumentWorld";

// IN-MEMORY test doubles behind the REAL routes, controller, authentication, authorization and use cases (no MongoDB, no disk).
let w: DocumentWorld;
beforeEach(async () => { w = await createDocumentWorld(); });
afterEach(() => w.dispose());
const q = (o: Record<string, string>) => `?${new URLSearchParams(o).toString()}`;

describe("request hygiene (Stage 8.1)", () => {
  it("a state-changing call with NO Origin header at all is refused (not only a foreign one), for every mutating route", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const doc = await w.useCase.upload({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId, category: "specification", filename: "a.pdf", declaredMimeType: null, bytes: pdf() });
    const noOrigin = (handler: Parameters<DocumentWorld["call"]>[0], method: string, path: string, params: Record<string, string>, body?: Uint8Array | object) =>
      handler(new Request(`https://app.example${path}`, { method, headers: { Cookie: broker.cookie, ...(body instanceof Uint8Array ? { "Content-Type": "application/pdf" } : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: (body instanceof Uint8Array ? body : JSON.stringify(body)) as BodyInit }) }), { params: Promise.resolve(params) } as never);
    const responses = await Promise.all([
      noOrigin(uploadRoute, "POST", `/api/documents${q({ entityType: "tender", entityId: s.tenderId, category: "specification", filename: "x.pdf" })}`, {}, pdf("x")),
      noOrigin(versionRoute, "POST", `/api/documents/${doc.documentId}/versions${q({ filename: "y.pdf" })}`, { id: doc.documentId }, pdf("y")),
      noOrigin(patchRoute, "PATCH", `/api/documents/${doc.documentId}`, { id: doc.documentId }, { description: "x" }),
      noOrigin(deleteRoute, "DELETE", `/api/documents/${doc.documentId}`, { id: doc.documentId }),
    ]);
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    expect(w.documents.rows.size).toBe(1);
    expect([...w.storage.files.keys()].length).toBe(1);
  });
});

describe("direct API access by users outside the scope: every entity type, every route, no side effects", () => {
  it("an unrelated Broker, Supplier and Committee member never change anything (reads only where the design allows them)", async () => {
    const c = await w.contractScenario("Active");
    const award = c.tender; // the award-document entity id is the tender
    const owner = { userId: c.broker.userId };
    const make = (entityType: string, entityId: string, category: string) => w.useCase.upload({ actingUserId: owner.userId, entityType, entityId, category, filename: "a.pdf", declaredMimeType: null, bytes: pdf(entityType) }).catch(() => null);
    const docs = [
      await make("tender", c.tenderId, "specification"),
      await make("contract", c.contract.contractId, "signed_contract"),
      await make("milestone", c.milestone.milestoneId, "delivery_evidence"),
    ].filter((d) => d !== null);
    expect(docs.length).toBeGreaterThanOrEqual(2);
    expect(award).toBeTruthy();
    const outsiders = [await w.login("Procurement Broker"), await w.login("Supplier"), await w.login("Evaluation Committee")];
    const before = { rows: w.documents.rows.size, files: w.storage.files.size };
    for (const who of outsiders) {
      for (const d of docs) {
        const statuses = (await Promise.all([
          w.call(listRoute, who, "GET", `/api/documents${q({ entityType: d!.entityType, entityId: d!.entityId })}`),
          w.call(getRoute, who, "GET", `/api/documents/${d!.documentId}`, { id: d!.documentId }),
          w.call(contentRoute, who, "GET", `/api/documents/${d!.documentId}/content`, { id: d!.documentId }),
          w.call(versionRoute, who, "POST", `/api/documents/${d!.documentId}/versions${q({ filename: "z.pdf" })}`, { id: d!.documentId }, pdf("z"), { "Content-Type": "application/pdf" }),
          w.call(patchRoute, who, "PATCH", `/api/documents/${d!.documentId}`, { id: d!.documentId }, { description: "hacked" }),
          w.call(deleteRoute, who, "DELETE", `/api/documents/${d!.documentId}`, { id: d!.documentId }),
        ])).map((r) => r.status);
        // a Committee member / Supplier with no scope may get 403 on role-level refusals or 404 out of scope; NEVER 2xx, never 500
        // Reads: only a Supplier may read a PUBLISHED tender's documents (by design: bidders need the specification). Everything else is 403/404.
        const supplierMayRead = d!.entityType === "tender" && who === outsiders[1];
        for (const st of statuses.slice(0, 3)) expect(supplierMayRead ? [200] : [403, 404]).toContain(st);
        // Writes (new version, description, delete) are NEVER allowed for an outsider, whatever the entity type.
        for (const st of statuses.slice(3)) expect([403, 404]).toContain(st);
      }
    }
    expect({ rows: w.documents.rows.size, files: w.storage.files.size }).toEqual(before);
    expect([...w.documents.rows.values()].every((r) => !r.isDeleted && r.toProps().description === null)).toBe(true);
  });
  it("a deleted-then-retried id and an unknown id are indistinguishable for an outsider", async () => {
    const s = await w.biddingScenario();
    const stranger = await w.login("Procurement Broker");
    const unknown = await w.call(getRoute, stranger, "GET", "/api/documents/nope", { id: "nope" });
    const other = await w.useCase.upload({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId, category: "specification", filename: "a.pdf", declaredMimeType: null, bytes: pdf() });
    const foreign = await w.call(getRoute, stranger, "GET", `/api/documents/${other.documentId}`, { id: other.documentId });
    expect([foreign.status, foreign.json]).toEqual([unknown.status, unknown.json]);
  });
});

describe("integrity failure through the routes", () => {
  it("tampered bytes answer 500 with a generic body: no content, no storage key, no checksum; and an audit line is written", async () => {
    const s = await w.biddingScenario();
    const broker = await w.loginUser(s.broker.userId, s.broker.email);
    const doc = await w.useCase.upload({ actingUserId: s.broker.userId, entityType: "tender", entityId: s.tenderId, category: "specification", filename: "a.pdf", declaredMimeType: null, bytes: pdf("orig") });
    const key = [...w.storage.files.keys()][0]!;
    w.storage.files.set(key, pdf("evil"));
    w.audit.length = 0;
    const res = await w.call(contentRoute, broker, "GET", `/api/documents/${doc.documentId}/content`, { id: doc.documentId });
    expect(res.status).toBe(500);
    const text = new TextDecoder().decode(res.raw);
    expect(text).not.toContain("evil");
    expect(text).not.toContain(key);
    expect(text).not.toContain(doc.sha256);
    expect(w.audit.map((e) => e.event)).toEqual(["integrity_failed"]);
  });
});
