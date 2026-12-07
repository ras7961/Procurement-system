import type { Collection } from "mongodb";
import { DeliberationRecord, type DeliberationKind } from "@/entities/DeliberationRecord";
import { AppError, DatabaseOperationException, EvaluationRepositoryException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { DeliberationRecordRepositoryInterface } from "@/interfaces/repositories/DeliberationRecordRepositoryInterface";
import { describeDriverError } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";
import { toDomainDate } from "./userDocumentMapper";

export const DELIBERATION_RECORDS_COLLECTION = "deliberationRecords";

interface RecordDocument {
  _id: string;
  tenderId: string;
  round: number;
  bidId: string | null;
  criterionId: string | null;
  kind: DeliberationKind;
  note: string;
  recordedBy: string;
  recordedAt: Date;
}

function toEntity(d: RecordDocument): DeliberationRecord {
  try {
    const { _id, recordedAt, ...rest } = d;
    return DeliberationRecord.restore({ ...rest, recordId: String(_id), recordedAt: toDomainDate(recordedAt) });
  } catch (error) {
    throw new EvaluationRepositoryException({ cause: error, details: { reason: "stored deliberation record is invalid", ...describeDriverError(error) } });
  }
}

/** repositories.MongoDeliberationRecordRepository (Stage 10.3A): insert and read only. */
export class MongoDeliberationRecordRepository implements DeliberationRecordRepositoryInterface {
  readonly #connection: MongoDBConnection;
  readonly #collectionName: string;
  #indexes: Promise<void> | null = null;

  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#connection = connection;
    this.#collectionName = options.collectionName ?? DELIBERATION_RECORDS_COLLECTION;
  }

  create(record: DeliberationRecord) {
    return this.#run(async (c) => {
      const { recordId, recordedAt, ...rest } = record.toJSON();
      await c.insertOne({ _id: recordId, ...rest, recordedAt: new Date(recordedAt) });
      return record;
    });
  }

  findByTenderId(tenderId: string, round: number, limit: number) {
    return this.#run(async (c) => (await c.find({ tenderId, round }).sort({ recordedAt: 1, _id: 1 }).limit(Math.max(1, Math.min(limit, 500))).toArray()).map(toEntity));
  }

  async #run<T>(operation: (c: Collection<RecordDocument>) => Promise<T>): Promise<T> {
    try {
      const collection = (await this.#connection.getDatabase()).collection<RecordDocument>(this.#collectionName);
      this.#indexes ??= collection.createIndex({ tenderId: 1, round: 1, recordedAt: 1 }, { name: "tender_round_time" }).then(() => undefined).catch((error) => { this.#indexes = null; throw error; });
      await this.#indexes;
      return await operation(collection);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
    }
  }
}
