import { DatabaseOperationException, DocumentChangeNotAllowedException } from "@/entities/exceptions";
import { ProcurementDocument, type DocumentEntityType, type ProcurementDocumentProps } from "@/entities/ProcurementDocument";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { DocumentRepositoryInterface } from "@/interfaces/repositories/DocumentRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const DOCUMENTS_COLLECTION = "documents";
export const DOCUMENT_SERIES_VERSION_INDEX = "seriesId_version_unique";
export const DOCUMENT_STORAGE_KEY_INDEX = "storageKey_unique";
export const DOCUMENT_ENTITY_INDEX = "entityType_entityId_uploadedAt";

type Doc = Omit<ProcurementDocumentProps, "documentId"> & { _id: string };
type StringKeyed = Record<string, unknown>;
const toDoc = (d: ProcurementDocument): Doc => { const { documentId, ...rest } = d.toProps(); return { _id: documentId, ...rest }; };
function fromDoc(d: Doc): ProcurementDocument {
  try {
    const { _id, ...rest } = d;
    return ProcurementDocument.restore({ documentId: _id, ...rest });
  } catch (error) {
    throw new DatabaseOperationException({ cause: error, details: { reason: "stored document record is invalid" } });
  }
}

/**
 * MongoDB implementation of DocumentRepositoryInterface (metadata only: file bytes are never stored here).
 * Single-document atomic operations only, so it behaves the same on a standalone server and on a replica set.
 */
export class MongoDocumentRepository implements DocumentRepositoryInterface {
  readonly #db: CollectionRunner<StringKeyed>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<StringKeyed>(connection, options.collectionName ?? DOCUMENTS_COLLECTION, [
      { key: { seriesId: 1, version: 1 }, name: DOCUMENT_SERIES_VERSION_INDEX, unique: true },
      { key: { storageKey: 1 }, name: DOCUMENT_STORAGE_KEY_INDEX, unique: true },
      { key: { entityType: 1, entityId: 1, uploadedAt: 1 }, name: DOCUMENT_ENTITY_INDEX },
    ]);
  }

  create(document: ProcurementDocument) {
    return this.#db.run(async (c) => {
      try {
        await c.insertOne(toDoc(document) as never);
      } catch (error) {
        if (isDuplicateKeyOn(error, "version", DOCUMENT_SERIES_VERSION_INDEX) || isDuplicateKeyOn(error, "seriesId", DOCUMENT_SERIES_VERSION_INDEX)) {
          throw new DocumentChangeNotAllowedException("another version of this document was uploaded at the same time; reload and try again");
        }
        throw error;
      }
      return document;
    });
  }

  findById(documentId: string) {
    return this.#db.run(async (c) => {
      const d = await c.findOne({ _id: documentId } as never);
      return d ? fromDoc(d as unknown as Doc) : null;
    });
  }

  findByEntity(entityType: DocumentEntityType, entityId: string, options: { includeDeleted?: boolean } = {}) {
    return this.#db.run(async (c) => {
      const filter: StringKeyed = { entityType, entityId };
      if (!options.includeDeleted) filter.status = "Active";
      return (await c.find(filter as never).sort({ uploadedAt: 1, _id: 1 }).limit(1000).toArray()).map((d) => fromDoc(d as unknown as Doc));
    });
  }

  findBySeries(seriesId: string) {
    return this.#db.run(async (c) => (await c.find({ seriesId } as never).sort({ version: 1 }).limit(1000).toArray()).map((d) => fromDoc(d as unknown as Doc)));
  }

  markDeleted(documentId: string, deletedBy: string, now: Date) {
    return this.#db.run(async (c) => {
      const d = await c.findOneAndUpdate({ _id: documentId, status: "Active" } as never, { $set: { status: "Deleted", deletedBy, deletedAt: now } } as never, { returnDocument: "after" });
      return d ? fromDoc(d as unknown as Doc) : null;
    });
  }

  updateDescription(documentId: string, description: string | null) {
    return this.#db.run(async (c) => {
      const d = await c.findOneAndUpdate({ _id: documentId, status: "Active" } as never, { $set: { description } } as never, { returnDocument: "after" });
      return d ? fromDoc(d as unknown as Doc) : null;
    });
  }
}
