import { describe, expect, it } from "vitest";
import { DocumentChangeNotAllowedException } from "@/entities/exceptions";
import { ProcurementDocument } from "@/entities/ProcurementDocument";
import type { DocumentRepositoryInterface } from "@/interfaces/repositories/DocumentRepositoryInterface";

const T0 = new Date("2026-03-01T10:00:00.000Z");
let n = 0;
export function makeDoc(overrides: Partial<Parameters<typeof ProcurementDocument.create>[0]> = {}): ProcurementDocument {
  n += 1;
  const id = overrides.documentId ?? `doc-${n}-${Math.random().toString(16).slice(2, 8)}`;
  return ProcurementDocument.create({
    documentId: id, seriesId: id, version: 1, entityType: "tender", entityId: "tender-1", category: "specification", originalFilename: "spec.pdf",
    storageKey: Array.from({ length: 32 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join(""), mimeType: "application/pdf", sizeBytes: 10,
    sha256: "a".repeat(64), uploadedBy: "user-1", uploadedAt: new Date(T0.getTime() + n * 1000), ...overrides,
  });
}

/** The behaviour every DocumentRepositoryInterface implementation must have (in-memory, Mongo over a fake collection, REAL MongoDB). */
export function runDocumentContract(label: string, make: () => DocumentRepositoryInterface) {
  describe(`DocumentRepositoryInterface contract: ${label}`, () => {
    it("creates and finds by id, round-tripping every field", async () => {
      const repo = make();
      const d = makeDoc({ description: "Technical specification" });
      await repo.create(d);
      expect((await repo.findById(d.documentId))!.toProps()).toEqual(d.toProps());
      expect(await repo.findById("missing")).toBeNull();
    });
    it("lists one entity's documents oldest first, hides deleted ones unless asked, and never mixes entities", async () => {
      const repo = make();
      const a = makeDoc({ entityId: "t-A" });
      const b = makeDoc({ entityId: "t-A", category: "amendment" });
      const other = makeDoc({ entityId: "t-B" });
      const asBid = makeDoc({ entityType: "bid", entityId: "t-A", category: "attachment" });
      for (const d of [b, a, other, asBid]) await repo.create(d);
      const byTime = [a, b].sort((x, y) => x.toProps().uploadedAt.getTime() - y.toProps().uploadedAt.getTime()).map((d) => d.documentId);
      expect((await repo.findByEntity("tender", "t-A")).map((d) => d.documentId)).toEqual(byTime);
      await repo.markDeleted(a.documentId, "u", T0);
      expect((await repo.findByEntity("tender", "t-A")).map((d) => d.documentId)).toEqual([b.documentId]);
      expect((await repo.findByEntity("tender", "t-A", { includeDeleted: true })).length).toBe(2);
      expect((await repo.findByEntity("bid", "t-A")).map((d) => d.documentId)).toEqual([asBid.documentId]);
    });
    it("versions share a series; (seriesId, version) is unique, so a racing duplicate version is refused", async () => {
      const repo = make();
      const v1 = makeDoc();
      const v2 = makeDoc({ seriesId: v1.seriesId, version: 2 });
      await repo.create(v1);
      await repo.create(v2);
      expect((await repo.findBySeries(v1.seriesId)).map((d) => d.toProps().version)).toEqual([1, 2]);
      await expect(repo.create(makeDoc({ seriesId: v1.seriesId, version: 2 }))).rejects.toBeInstanceOf(DocumentChangeNotAllowedException);
      expect((await repo.findBySeries(v1.seriesId)).length).toBe(2);
    });
    it("two concurrent creates of the same version: exactly one wins", async () => {
      const repo = make();
      const v1 = makeDoc();
      await repo.create(v1);
      const results = await Promise.allSettled([repo.create(makeDoc({ seriesId: v1.seriesId, version: 2 })), repo.create(makeDoc({ seriesId: v1.seriesId, version: 2 }))]);
      expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
      expect((await repo.findBySeries(v1.seriesId)).length).toBe(2);
    });
    it("markDeleted is a soft delete that happens once (the record and its storage key stay)", async () => {
      const repo = make();
      const d = makeDoc();
      await repo.create(d);
      const deleted = (await repo.markDeleted(d.documentId, "user-9", T0))!;
      expect(deleted.toProps()).toMatchObject({ status: "Deleted", deletedBy: "user-9", storageKey: d.storageKey });
      expect(await repo.markDeleted(d.documentId, "user-8", T0)).toBeNull();
      expect((await repo.findById(d.documentId))!.toProps().deletedBy).toBe("user-9");
      expect(await repo.markDeleted("missing", "u", T0)).toBeNull();
    });
    it("updateDescription changes only the description of an Active record", async () => {
      const repo = make();
      const d = makeDoc({ description: "old" });
      await repo.create(d);
      expect((await repo.updateDescription(d.documentId, "new"))!.toProps()).toEqual({ ...d.toProps(), description: "new" });
      expect((await repo.updateDescription(d.documentId, null))!.toProps().description).toBeNull();
      await repo.markDeleted(d.documentId, "u", T0);
      expect(await repo.updateDescription(d.documentId, "x")).toBeNull();
      expect(await repo.updateDescription("missing", "x")).toBeNull();
    });
  });
}
