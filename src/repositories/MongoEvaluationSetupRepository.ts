import type { Collection } from "mongodb";
import { EvaluationSetup, type EvaluationMethod, type ProcurementType } from "@/entities/EvaluationSetup";
import { AppError, DatabaseOperationException, EvaluationRepositoryException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";
import { describeDriverError } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";
import { toDomainDate } from "./userDocumentMapper";

export const EVALUATION_SETUPS_COLLECTION = "evaluationSetups";

interface SetupDocument {
  _id: string; // the tenderId: one methodology per tender
  procurementType: ProcurementType;
  method: EvaluationMethod;
  minimumTechnicalScore: number | null;
  technicalWeight: number | null;
  financialWeight: number | null;
  /** Stage 10.3A. Absent in documents stored before it. */
  criteria?: Array<{ criterionId: string; name: string; description: string; guidance: string; maxScore: number; weight: number }>;
  updatedBy: string;
  updatedAt: Date;
}

function toEntity(d: SetupDocument): EvaluationSetup {
  try {
    const { _id, updatedAt, ...rest } = d;
    return EvaluationSetup.restore({ ...rest, tenderId: String(_id), updatedAt: toDomainDate(updatedAt) });
  } catch (error) {
    throw new EvaluationRepositoryException({ cause: error, details: { reason: "stored evaluation setup is invalid", ...describeDriverError(error) } });
  }
}

/** repositories.MongoEvaluationSetupRepository: `_id` is the tenderId, so a tender can have only one methodology record. */
export class MongoEvaluationSetupRepository implements EvaluationSetupRepositoryInterface {
  readonly #connection: MongoDBConnection;
  readonly #collectionName: string;

  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#connection = connection;
    this.#collectionName = options.collectionName ?? EVALUATION_SETUPS_COLLECTION;
  }

  findByTenderId(tenderId: string) {
    return this.#run(async (c) => {
      const d = await c.findOne({ _id: tenderId });
      return d ? toEntity(d) : null;
    });
  }

  save(setup: EvaluationSetup) {
    return this.#run(async (c) => {
      const { tenderId, updatedAt, ...rest } = setup.toJSON();
      const changes = { ...rest, updatedAt: new Date(updatedAt) };
      const updated = await c.findOneAndUpdate({ _id: tenderId }, { $set: changes }, { returnDocument: "after" });
      if (updated) return toEntity(updated);
      try {
        await c.insertOne({ _id: tenderId, ...changes });
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code !== 11000) throw error;
        await c.findOneAndUpdate({ _id: tenderId }, { $set: changes }, { returnDocument: "after" }); // another request created it first
      }
      return toEntity((await c.findOne({ _id: tenderId }))!);
    });
  }

  async #run<T>(operation: (c: Collection<SetupDocument>) => Promise<T>): Promise<T> {
    try {
      return await operation((await this.#connection.getDatabase()).collection<SetupDocument>(this.#collectionName));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
    }
  }
}
