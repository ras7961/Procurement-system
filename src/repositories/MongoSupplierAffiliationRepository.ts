import { DuplicateSupplierAffiliationException, SupplierAffiliationRepositoryException } from "@/entities/exceptions";
import { SupplierAffiliation, type SupplierAffiliationProps } from "@/entities/SupplierAffiliation";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { normalizeAffiliationPaging, type SupplierAffiliationRepositoryInterface } from "@/interfaces/repositories/SupplierAffiliationRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const SUPPLIER_AFFILIATIONS_COLLECTION = "supplierAffiliations";
export const SUPPLIER_AFFILIATION_UNIQUE_INDEX = "supplierId_userId_unique";
export const SUPPLIER_AFFILIATION_USER_INDEX = "userId_recordedAt";

type Doc = Omit<SupplierAffiliationProps, "affiliationId"> & { _id: string };
type StringKeyed = Record<string, unknown>;
const toDoc = (a: SupplierAffiliation): Doc => { const { affiliationId, ...rest } = a.toProps(); return { _id: affiliationId, ...rest }; };
const fromDoc = (d: Doc): SupplierAffiliation => { const { _id, ...rest } = d; return SupplierAffiliation.restore({ affiliationId: _id, ...rest }); };

/** MongoDB implementation of SupplierAffiliationRepositoryInterface. */
export class MongoSupplierAffiliationRepository implements SupplierAffiliationRepositoryInterface {
  readonly #db: CollectionRunner<StringKeyed>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<StringKeyed>(
      connection,
      options.collectionName ?? SUPPLIER_AFFILIATIONS_COLLECTION,
      [
        { key: { supplierId: 1, userId: 1 }, name: SUPPLIER_AFFILIATION_UNIQUE_INDEX, unique: true },
        { key: { userId: 1, recordedAt: 1, _id: 1 }, name: SUPPLIER_AFFILIATION_USER_INDEX },
      ],
      (e) =>
        isDuplicateKeyOn(e, "supplierId", SUPPLIER_AFFILIATION_UNIQUE_INDEX) ? new DuplicateSupplierAffiliationException({ cause: e })
        : isDuplicateKeyOn(e, "_id", "_id_") ? new SupplierAffiliationRepositoryException({ cause: e, details: { reason: "duplicate affiliation id" } })
        : null,
    );
  }
  create(affiliation: SupplierAffiliation) {
    return this.#db.run(async (c) => {
      const doc = toDoc(affiliation);
      await c.insertOne(doc as never);
      return fromDoc(doc);
    });
  }
  findByUserId(userId: string, paging?: { limit?: number; skip?: number }) { return this.#page({ userId }, paging); }
  findBySupplierId(supplierId: string, paging?: { limit?: number; skip?: number }) { return this.#page({ supplierId }, paging); }
  #page(filter: StringKeyed, paging?: { limit?: number; skip?: number }) {
    const { limit, skip } = normalizeAffiliationPaging(paging);
    return this.#db.run(async (c) => (await c.find(filter as never).sort({ recordedAt: 1, _id: 1 }).skip(skip).limit(limit).toArray()).map((d) => fromDoc(d as unknown as Doc)));
  }
}
