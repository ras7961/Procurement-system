import { describe, expect, it } from "vitest";
import { ProcurementDocument } from "@/entities/ProcurementDocument";
import { InvalidProcurementDocumentException } from "@/entities/exceptions";
import { MongoDocumentRepository, DOCUMENT_SERIES_VERSION_INDEX, DOCUMENT_STORAGE_KEY_INDEX } from "@/repositories/MongoDocumentRepository";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { InMemoryDocumentRepository } from "../support/InMemoryDocumentRepository";
import { makeDoc, runDocumentContract } from "../support/documentRepositoryContract";

// In-memory double and Mongo repository over a FAKE collection. The same contract runs against REAL MongoDB in tests/integration/mongo-documents.test.ts.
runDocumentContract("in-memory", () => new InMemoryDocumentRepository());
runDocumentContract("Mongo repository (fake collection)", () => new MongoDocumentRepository(fakeConnection(new FakeMongoCollection())));

describe("ProcurementDocument entity", () => {
  const ok = () => makeDoc().toProps();
  it("validates every field, including category per entity type", () => {
    for (const bad of [{ documentId: "" }, { version: 0 }, { entityType: "invoice" }, { category: "financial_proposal" /* a bid category on a tender */ }, { originalFilename: "" }, { storageKey: "../x" }, { storageKey: "A".repeat(32) }, { sha256: "xyz" }, { sizeBytes: 0 }, { mimeType: "" }, { description: "x".repeat(501) }]) {
      expect(() => ProcurementDocument.restore({ ...ok(), ...bad } as never), JSON.stringify(bad)).toThrow(InvalidProcurementDocumentException);
    }
  });
  it("a Deleted record needs deletedBy/deletedAt, an Active one must not have them", () => {
    expect(() => ProcurementDocument.restore({ ...ok(), status: "Deleted" })).toThrow(InvalidProcurementDocumentException);
    expect(() => ProcurementDocument.restore({ ...ok(), deletedBy: "u", deletedAt: new Date() })).toThrow(InvalidProcurementDocumentException);
  });
  it("create() starts Active with no description by default", () => expect(makeDoc().toProps()).toMatchObject({ status: "Active", description: null, deletedBy: null }));
});

describe("Mongo document indexes", () => {
  it("declares the unique (seriesId, version) and unique storageKey indexes", async () => {
    const collection = new FakeMongoCollection();
    const repo = new MongoDocumentRepository(fakeConnection(collection));
    await repo.findById("x"); // first use creates the indexes
    const names = JSON.stringify(collection.indexes ?? collection);
    expect(names).toContain(DOCUMENT_SERIES_VERSION_INDEX);
    expect(names).toContain(DOCUMENT_STORAGE_KEY_INDEX);
  });
});
