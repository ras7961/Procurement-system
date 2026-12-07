import type { Collection } from "mongodb";
import type { AIAnalysis, AnalysisStatus, FollowUp } from "@/entities/AIAnalysis";
import { AIAnalysisNotFoundException, AIAnalysisRepositoryException, AppError, DatabaseOperationException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { normalizeAnalysisQuery, type AIAnalysisQuery, type AIAnalysisRepositoryInterface } from "@/interfaces/repositories/AIAnalysisRepositoryInterface";
import { toAIAnalysis, toAIAnalysisDocument, type AIAnalysisDocument } from "./aiAnalysisDocumentMapper";
import { describeDriverError } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const AI_ANALYSES_COLLECTION = "aiAnalyses";
export const AI_ANALYSIS_TENDER_INDEX = "tenderId_analysisDate";

/** repositories.MongoAIAnalysisRepository (ODD): `_id` is the analysisId; updates are conditional on the status read. */
export class MongoAIAnalysisRepository implements AIAnalysisRepositoryInterface {
  readonly #connection: MongoDBConnection;
  readonly #collectionName: string;
  #indexes: Promise<void> | null = null;

  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#connection = connection;
    this.#collectionName = options.collectionName ?? AI_ANALYSES_COLLECTION;
  }

  create(analysis: AIAnalysis): Promise<AIAnalysis> {
    return this.#run(async (c) => {
      const document = toAIAnalysisDocument(analysis);
      await c.insertOne(document);
      return toAIAnalysis(document);
    });
  }

  findById(analysisId: string): Promise<AIAnalysis | null> {
    return this.#run(async (c) => {
      const document = await c.findOne({ _id: analysisId });
      return document ? toAIAnalysis(document) : null;
    });
  }

  findByTenderId(tenderId: string, query?: AIAnalysisQuery): Promise<AIAnalysis[]> {
    const { limit, skip } = normalizeAnalysisQuery(query);
    return this.#run(async (c) => (await c.find({ tenderId }).sort({ analysisDate: -1, _id: 1 }).skip(skip).limit(limit).toArray()).map(toAIAnalysis));
  }

  update(analysis: AIAnalysis, condition: { expectedStatus: AnalysisStatus }): Promise<AIAnalysis> {
    return this.#run(async (c) => {
      const { _id, ...changes } = toAIAnalysisDocument(analysis);
      const updated = await c.findOneAndUpdate({ _id, status: condition.expectedStatus }, { $set: changes }, { returnDocument: "after" });
      if (!updated) {
        if (!(await c.findOne({ _id }))) throw new AIAnalysisNotFoundException();
        throw new AIAnalysisRepositoryException({ details: { reason: "the analysis was changed by another request" } });
      }
      return toAIAnalysis(updated);
    });
  }

  appendFollowUp(analysisId: string, followUp: FollowUp, max: number): Promise<AIAnalysis> {
    return this.#run(async (c) => {
      const updated = await c.findOneAndUpdate(
        { _id: analysisId, status: "Completed", [`followUps.${Math.max(max - 1, 0)}`]: { $exists: false } },
        { $push: { followUps: followUp } },
        { returnDocument: "after" },
      );
      if (!updated) {
        if (!(await c.findOne({ _id: analysisId }))) throw new AIAnalysisNotFoundException();
        throw new AIAnalysisRepositoryException({ details: { reason: "the analysis cannot take another follow-up" } });
      }
      return toAIAnalysis(updated);
    });
  }

  async #run<T>(operation: (c: Collection<AIAnalysisDocument>) => Promise<T>): Promise<T> {
    try {
      const collection = (await this.#connection.getDatabase()).collection<AIAnalysisDocument>(this.#collectionName);
      this.#indexes ??= collection
        .createIndex({ tenderId: 1, analysisDate: -1 }, { name: AI_ANALYSIS_TENDER_INDEX })
        .then(() => undefined)
        .catch((error: unknown) => {
          this.#indexes = null;
          throw error;
        });
      await this.#indexes;
      return await operation(collection);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: unknown } | null)?.code === 11000) throw new AIAnalysisRepositoryException({ cause: error, details: { reason: "duplicate analysisId" } });
      throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
    }
  }
}
