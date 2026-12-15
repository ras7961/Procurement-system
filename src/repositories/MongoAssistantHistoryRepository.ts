import { AssistantInteraction, type AssistantFeedbackRating } from "@/entities/AssistantHistory";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { AssistantFeedbackCounts, AssistantHistoryRepositoryInterface } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";

export const ASSISTANT_HISTORY_COLLECTION = "assistant_history";
export const ASSISTANT_HISTORY_TTL_INDEX = "assistant_history_expiresAt_ttl";
export const ASSISTANT_HISTORY_USER_INDEX = "assistant_history_user_recent";
export const ASSISTANT_HISTORY_CREATED_INDEX = "assistant_history_createdAt";

export interface AssistantHistoryDocument {
  _id: string;
  userId: string;
  role: string;
  question: string;
  answer: string;
  sourcesUsed: string[];
  nextStepsCount: number;
  createdAt: Date;
  expiresAt: Date;
  feedback: { rating: AssistantFeedbackRating; comment: string | null; at: Date } | null;
}

interface RoleRow { _id: string; total: number; helpful: number; notHelpful: number }

/**
 * repositories.MongoAssistantHistoryRepository, implementing AssistantHistoryRepositoryInterface.
 *
 * - Collection `assistant_history`, `_id` = interaction id (so a retried record is idempotent).
 * - TTL index on `expiresAt` (90 days after creation): MongoDB deletes a turn shortly after it, without a cleanup job.
 * - Index `{ userId, createdAt }` for the owner's own recent history; every read/update includes `userId` in the filter, so one user can never
 *   read or rate another's turn.
 * - A repository failure is a `DatabaseOperationException` (translated by the shared runner), so the API can answer 503 when the database is down.
 */
export class MongoAssistantHistoryRepository implements AssistantHistoryRepositoryInterface {
  readonly #runner: CollectionRunner<AssistantHistoryDocument>;

  constructor(connection: MongoDBConnection, collectionName: string = ASSISTANT_HISTORY_COLLECTION) {
    this.#runner = createCollectionRunner<AssistantHistoryDocument>(connection, collectionName, [
      { key: { userId: 1, createdAt: -1 }, name: ASSISTANT_HISTORY_USER_INDEX },
      { key: { createdAt: 1 }, name: ASSISTANT_HISTORY_CREATED_INDEX },
      { key: { expiresAt: 1 }, name: ASSISTANT_HISTORY_TTL_INDEX, expireAfterSeconds: 0 },
    ]);
  }

  async record(interaction: AssistantInteraction): Promise<void> {
    const p = interaction.toProps();
    await this.#runner.run((c) => c.updateOne({ _id: p.interactionId }, { $setOnInsert: toDocument(p) }, { upsert: true }).then(() => undefined));
  }

  async listForUser(userId: string, limit: number): Promise<AssistantInteraction[]> {
    const rows = await this.#runner.run((c) => c.find({ userId } as never).sort({ createdAt: -1 }).limit(Math.max(1, Math.min(limit, 100))).toArray());
    return rows.map((row) => AssistantInteraction.restore(fromDocument(row)));
  }

  async clearForUser(userId: string): Promise<number> {
    const result = await this.#runner.run((c) => c.deleteMany({ userId } as never));
    return result.deletedCount;
  }

  async setFeedback(userId: string, interactionId: string, rating: AssistantFeedbackRating, comment: string | null, at: Date): Promise<AssistantInteraction | null> {
    const updated = await this.#runner.run((c) => c.findOneAndUpdate(
      { _id: interactionId, userId } as never,
      { $set: { feedback: { rating, comment, at } } } as never,
      { returnDocument: "after" },
    ));
    return updated ? AssistantInteraction.restore(fromDocument(updated as unknown as AssistantHistoryDocument)) : null;
  }

  async summary(since: Date): Promise<AssistantFeedbackCounts> {
    const rows = await this.#runner.run((c) => c.aggregate<RoleRow>([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: "$role", total: { $sum: 1 }, helpful: { $sum: { $cond: [{ $eq: ["$feedback.rating", "helpful"] }, 1, 0] } }, notHelpful: { $sum: { $cond: [{ $eq: ["$feedback.rating", "not_helpful"] }, 1, 0] } } } },
      { $sort: { total: -1, _id: 1 } },
    ]).toArray());
    const byRole = rows.filter((r): r is RoleRow => typeof r?._id === "string").map((r) => ({ role: r._id, total: r.total, helpful: r.helpful, notHelpful: r.notHelpful }));
    const total = byRole.reduce((sum, r) => sum + r.total, 0);
    const helpful = byRole.reduce((sum, r) => sum + r.helpful, 0);
    const notHelpful = byRole.reduce((sum, r) => sum + r.notHelpful, 0);
    return { total, helpful, notHelpful, withoutFeedback: total - helpful - notHelpful, byRole };
  }
}

type InteractionProps = ReturnType<AssistantInteraction["toProps"]>;

function toDocument(p: InteractionProps): AssistantHistoryDocument {
  return { _id: p.interactionId, userId: p.userId, role: p.role, question: p.question, answer: p.answer, sourcesUsed: [...p.sourcesUsed], nextStepsCount: p.nextStepsCount, createdAt: p.createdAt, expiresAt: p.expiresAt, feedback: p.feedback };
}

function fromDocument(doc: AssistantHistoryDocument): InteractionProps {
  return {
    interactionId: doc._id,
    userId: doc.userId,
    role: doc.role,
    question: doc.question,
    answer: doc.answer,
    sourcesUsed: Array.isArray(doc.sourcesUsed) ? [...doc.sourcesUsed] : [],
    nextStepsCount: doc.nextStepsCount,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    feedback: doc.feedback ? { rating: doc.feedback.rating, comment: doc.feedback.comment, at: doc.feedback.at } : null,
  };
}
