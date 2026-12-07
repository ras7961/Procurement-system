import { DuplicateReevaluationException, ReevaluationRepositoryException } from "@/entities/exceptions";
import { Reevaluation, type ReevaluationProps } from "@/entities/Reevaluation";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const REEVALUATIONS_COLLECTION = "reevaluations";
export const REEVALUATION_AWARD_INDEX = "awardId_unique";
export const REEVALUATION_ROUND_INDEX = "tenderId_round_unique";
export const REEVALUATION_OPEN_INDEX = "tenderId_open_unique";

type Doc = Omit<ReevaluationProps, "reevaluationId"> & { _id: string };
type StringKeyed = Record<string, unknown>;
const toDoc = (r: Reevaluation): Doc => { const { reevaluationId, ...rest } = r.toProps(); return { _id: reevaluationId, ...rest }; };
function fromDoc(d: Doc): Reevaluation {
  try {
    const { _id, ...rest } = d;
    return Reevaluation.restore({ reevaluationId: _id, ...rest });
  } catch (error) {
    throw new ReevaluationRepositoryException({ cause: error, details: { reason: "stored reevaluation is invalid" } });
  }
}

/**
 * MongoDB implementation of ReevaluationRepositoryInterface. Unique indexes: awardId (one reevaluation per returned award), (tenderId, round)
 * and tenderId for status Open only (at most one open reevaluation per tender). `complete` is a conditional write on status Open.
 */
export class MongoReevaluationRepository implements ReevaluationRepositoryInterface {
  readonly #db: CollectionRunner<StringKeyed>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<StringKeyed>(
      connection,
      options.collectionName ?? REEVALUATIONS_COLLECTION,
      [
        { key: { awardId: 1 }, name: REEVALUATION_AWARD_INDEX, unique: true },
        { key: { tenderId: 1, round: 1 }, name: REEVALUATION_ROUND_INDEX, unique: true },
        { key: { tenderId: 1 }, name: REEVALUATION_OPEN_INDEX, unique: true, partialFilterExpression: { status: "Open" } },
      ],
      (e) =>
        isDuplicateKeyOn(e, "awardId", REEVALUATION_AWARD_INDEX) || isDuplicateKeyOn(e, "tenderId", REEVALUATION_ROUND_INDEX) || isDuplicateKeyOn(e, "tenderId", REEVALUATION_OPEN_INDEX) ? new DuplicateReevaluationException({ cause: e })
        : isDuplicateKeyOn(e, "_id", "_id_") ? new ReevaluationRepositoryException({ cause: e, details: { reason: "duplicate reevaluation id" } })
        : null,
    );
  }
  create(reevaluation: Reevaluation) {
    return this.#db.run(async (c) => {
      const doc = toDoc(reevaluation);
      await c.insertOne(doc as never);
      return fromDoc(doc);
    });
  }
  findByAwardId(awardId: string) {
    return this.#db.run(async (c) => { const d = await c.findOne({ awardId } as never); return d ? fromDoc(d as unknown as Doc) : null; });
  }
  findOpenByTenderId(tenderId: string) {
    return this.#db.run(async (c) => { const d = await c.findOne({ tenderId, status: "Open" } as never); return d ? fromDoc(d as unknown as Doc) : null; });
  }
  findOpen(limit = 200) {
    const n = Math.min(Math.max(Math.trunc(limit), 1), 1000);
    return this.#db.run(async (c) => (await c.find({ status: "Open" } as never).sort({ initiatedAt: 1, _id: 1 }).limit(n).toArray()).map((d) => fromDoc(d as unknown as Doc)));
  }
  findByTenderId(tenderId: string) {
    return this.#db.run(async (c) => (await c.find({ tenderId } as never).sort({ round: 1, _id: 1 }).toArray()).map((d) => fromDoc(d as unknown as Doc)));
  }
  complete(reevaluation: Reevaluation) {
    return this.#db.run(async (c) => {
      const { _id, ...changes } = toDoc(reevaluation);
      const updated = await c.findOneAndUpdate({ _id, status: "Open" } as never, { $set: { status: "Completed", replacementReportId: changes.replacementReportId, completedAt: changes.completedAt } } as never, { returnDocument: "after" });
      if (updated) return fromDoc(updated as unknown as Doc);
      const stored = await c.findOne({ _id } as never);
      if (stored && (stored as unknown as Doc).status === "Completed" && (stored as unknown as Doc).replacementReportId === reevaluation.replacementReportId) return fromDoc(stored as unknown as Doc);
      throw new ReevaluationRepositoryException({ details: { reason: stored ? "the reevaluation was completed with a different report" : "the reevaluation does not exist" } });
    });
  }
}
