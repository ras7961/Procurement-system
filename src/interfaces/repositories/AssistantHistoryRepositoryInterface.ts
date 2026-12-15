import type { AssistantFeedbackRating, AssistantInteraction } from "@/entities/AssistantHistory";

/**
 * Stage 27: per-user storage of assistant turns and feedback.
 *
 * - Every query is scoped to ONE user; no method can read another user's turns.
 * - Records expire automatically 90 days after creation (the Mongo implementation uses a TTL index), and the owner can delete all of theirs.
 * - `summary` is the ONLY cross-user read. It returns counts only: never a user id, question or answer, so an administrator cannot see what
 *   anyone asked. It exists to show whether the assistant is helping, not to monitor people.
 */
export interface AssistantHistoryRepositoryInterface {
  /** Adds one turn. The interaction id is unique: storing the same turn twice is a no-op. */
  record(interaction: AssistantInteraction): Promise<void>;

  /** The user's own recent turns, newest first. */
  listForUser(userId: string, limit: number): Promise<AssistantInteraction[]>;

  /** Deletes every saved turn of that user and returns how many were removed. */
  clearForUser(userId: string): Promise<number>;

  /** Sets (or replaces) the feedback on one of the user's own turns. Returns null when the turn is not theirs or no longer exists. */
  setFeedback(userId: string, interactionId: string, rating: AssistantFeedbackRating, comment: string | null, at: Date): Promise<AssistantInteraction | null>;

  /** Counts by rating and role since `since`. No user identity is returned. */
  summary(since: Date): Promise<AssistantFeedbackCounts>;
}

export interface AssistantFeedbackCounts {
  total: number;
  helpful: number;
  notHelpful: number;
  withoutFeedback: number;
  byRole: Array<{ role: string; total: number; helpful: number; notHelpful: number }>;
}

export interface AssistantFeedbackSummary extends AssistantFeedbackCounts {
  windowDays: number;
}
