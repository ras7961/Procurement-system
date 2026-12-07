import type { Award } from "@/entities/Award";
import { AwardRepositoryException, DuplicateAwardException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { normalizeAwardPaging, type AwardFilters, type AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import { toAward, toAwardDocument, type AwardDocument } from "./awardDocumentMapper";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const AWARDS_COLLECTION = "awards";
/** Unique on tenderId, but ONLY among PendingApproval awards, matching the status model: MongoDB enforces "one pending award per tender" atomically. */
export const AWARD_PENDING_TENDER_INDEX = "tenderId_pending_unique";
/** Unique on evaluationReportId over ALL statuses: a report yields at most one award, so a decided award is never re-prepared from the same report. */
export const AWARD_REPORT_INDEX = "evaluationReportId_unique";

/** MongoDB implementation of AwardRepositoryInterface, on the shared connection. */
export class MongoAwardRepository implements AwardRepositoryInterface {
  readonly #db: CollectionRunner<AwardDocument>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner(
      connection,
      options.collectionName ?? AWARDS_COLLECTION,
      [
        { key: { tenderId: 1 }, name: AWARD_PENDING_TENDER_INDEX, unique: true, partialFilterExpression: { status: "PendingApproval" } },
        { key: { evaluationReportId: 1 }, name: AWARD_REPORT_INDEX, unique: true },
        { key: { selectedSupplierId: 1, createdAt: -1 }, name: "selectedSupplierId_createdAt" },
        { key: { status: 1, createdAt: -1 }, name: "status_createdAt" },
      ],
      (e) =>
        isDuplicateKeyOn(e, "tenderId", AWARD_PENDING_TENDER_INDEX) || isDuplicateKeyOn(e, "evaluationReportId", AWARD_REPORT_INDEX) ? new DuplicateAwardException({ cause: e })
        : isDuplicateKeyOn(e, "_id", "_id_") ? new AwardRepositoryException({ cause: e, details: { reason: "duplicate award id" } })
        : null,
    );
  }
  create(award: Award) {
    return this.#db.run(async (c) => {
      const doc = toAwardDocument(award);
      await c.insertOne(doc as never);
      return toAward(doc);
    });
  }
  findById(awardId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ _id: awardId } as never);
      return doc ? toAward(doc as unknown as AwardDocument) : null;
    });
  }
  findByTenderId(tenderId: string) {
    return this.#db.run(async (c) => {
      const [doc] = await c.find({ tenderId } as never).sort({ createdAt: -1, _id: 1 }).limit(1).toArray();
      return doc ? toAward(doc as unknown as AwardDocument) : null;
    });
  }
  findAll(filters: AwardFilters = {}) {
    const { limit, skip } = normalizeAwardPaging(filters);
    const filter: Record<string, unknown> = {};
    if (filters.tenderId !== undefined) filter.tenderId = filters.tenderId;
    if (filters.selectedSupplierId !== undefined) filter.selectedSupplierId = filters.selectedSupplierId;
    if (filters.status !== undefined) filter.status = filters.status;
    return this.#db.run(async (c) => (await c.find(filter as never).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit).toArray()).map((d) => toAward(d as unknown as AwardDocument)));
  }
}
