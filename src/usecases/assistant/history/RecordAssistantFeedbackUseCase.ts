import { AssistantHistoryNotFoundException, InvalidAssistantHistoryException } from "@/entities/exceptions";
import { MAX_ASSISTANT_FEEDBACK_COMMENT, type AssistantFeedbackRating } from "@/entities/AssistantHistory";
import type { AssistantHistoryRepositoryInterface } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";

export interface RecordAssistantFeedbackInput {
  actingUserId: string;
  interactionId: string;
  rating: string;
  comment?: string | null;
}

const RATINGS: readonly string[] = ["helpful", "not_helpful"];

/**
 * Stage 27: the user rates one of their OWN saved answers (helpful / not helpful, with an optional short comment). Rating again replaces the
 * previous rating. An answer that is not the caller's own, or no longer stored, is "not found" — never another user's answer.
 */
export class RecordAssistantFeedbackUseCase {
  constructor(private readonly history: AssistantHistoryRepositoryInterface, private readonly now: () => Date = () => new Date()) {}

  async execute(input: RecordAssistantFeedbackInput) {
    const issues: string[] = [];
    if (typeof input?.interactionId !== "string" || input.interactionId.trim() === "") issues.push("interactionId is required");
    if (typeof input?.rating !== "string" || !RATINGS.includes(input.rating)) issues.push("rating must be helpful or not_helpful");
    const comment = typeof input?.comment === "string" ? input.comment.trim() : null;
    if (comment !== null && comment.length > MAX_ASSISTANT_FEEDBACK_COMMENT) issues.push(`comment must be at most ${MAX_ASSISTANT_FEEDBACK_COMMENT} characters`);
    if (issues.length > 0) throw new InvalidAssistantHistoryException(issues);
    const updated = await this.history.setFeedback(input.actingUserId, input.interactionId.trim(), input.rating as AssistantFeedbackRating, comment === "" ? null : comment, this.now());
    if (updated === null) throw new AssistantHistoryNotFoundException();
    return updated.toJSON();
  }
}
