import { InvalidAssistantHistoryException } from "./exceptions";

/**
 * AssistantInteraction (Stage 27): ONE question-and-answer turn the signed-in user had with the AI assistant.
 *
 * It is stored only for that user, for 90 days (a Mongo TTL index removes it), and the user can clear their own history. It is NOT a record of
 * any procurement decision: it grants nothing and is never read by an award, evaluation or workflow rule. The stored text is capped and the
 * supplier identity never reaches the assistant, so this stays free of bid content beyond what the user already saw.
 *
 * `userId` is never returned by `toJSON()` (the caller is the owner); administrators only ever see aggregates (counts by rating and role).
 */
export const ASSISTANT_HISTORY_RETENTION_DAYS = 90;
export const MAX_ASSISTANT_QUESTION_LENGTH = 500;
export const MAX_ASSISTANT_ANSWER_LENGTH = 8_000;
export const MAX_ASSISTANT_SOURCES = 20;
export const MAX_ASSISTANT_SOURCE_LENGTH = 120;
export const MAX_ASSISTANT_FEEDBACK_COMMENT = 500;

export type AssistantFeedbackRating = "helpful" | "not_helpful";

export interface AssistantFeedback {
  rating: AssistantFeedbackRating;
  comment: string | null;
  at: Date;
}

export interface AssistantInteractionProps {
  interactionId: string;
  userId: string;
  role: string;
  question: string;
  answer: string;
  sourcesUsed: string[];
  nextStepsCount: number;
  createdAt: Date;
  expiresAt: Date;
  feedback: AssistantFeedback | null;
}

const ID = /^\S{1,200}$/;
const RATINGS: readonly unknown[] = ["helpful", "not_helpful"];

export class AssistantInteraction {
  readonly #p: AssistantInteractionProps;

  private constructor(props: AssistantInteractionProps) {
    const issues: string[] = [];
    if (typeof props?.interactionId !== "string" || !ID.test(props.interactionId)) issues.push("interactionId is required");
    if (typeof props?.userId !== "string" || !ID.test(props.userId)) issues.push("userId is required");
    if (typeof props?.role !== "string" || props.role.trim() === "" || props.role.length > 80) issues.push("role is invalid");
    if (typeof props?.question !== "string" || props.question.trim() === "" || props.question.length > MAX_ASSISTANT_QUESTION_LENGTH) issues.push(`question must be 1 to ${MAX_ASSISTANT_QUESTION_LENGTH} characters`);
    if (typeof props?.answer !== "string" || props.answer.trim() === "" || props.answer.length > MAX_ASSISTANT_ANSWER_LENGTH) issues.push(`answer must be 1 to ${MAX_ASSISTANT_ANSWER_LENGTH} characters`);
    if (!Array.isArray(props?.sourcesUsed) || props.sourcesUsed.length > MAX_ASSISTANT_SOURCES || props.sourcesUsed.some((s) => typeof s !== "string" || s === "" || s.length > MAX_ASSISTANT_SOURCE_LENGTH)) issues.push("sourcesUsed is invalid");
    if (!Number.isInteger(props?.nextStepsCount) || props.nextStepsCount < 0 || props.nextStepsCount > 10) issues.push("nextStepsCount is invalid");
    if (!(props?.createdAt instanceof Date) || Number.isNaN(props.createdAt.getTime())) issues.push("createdAt is invalid");
    if (!(props?.expiresAt instanceof Date) || Number.isNaN(props.expiresAt.getTime())) issues.push("expiresAt is invalid");
    else if (props.createdAt instanceof Date && !Number.isNaN(props.createdAt.getTime()) && props.expiresAt.getTime() <= props.createdAt.getTime()) issues.push("expiresAt is invalid");
    const feedback = props?.feedback;
    if (feedback !== null && feedback !== undefined) {
      if (!(RATINGS as readonly unknown[]).includes(feedback.rating)) issues.push("feedback rating is invalid");
      if (feedback.comment !== null && (typeof feedback.comment !== "string" || feedback.comment.length > MAX_ASSISTANT_FEEDBACK_COMMENT)) issues.push(`feedback comment must be at most ${MAX_ASSISTANT_FEEDBACK_COMMENT} characters`);
      if (!(feedback.at instanceof Date) || Number.isNaN(feedback.at.getTime())) issues.push("feedback date is invalid");
    }
    if (issues.length > 0) throw new InvalidAssistantHistoryException(issues);
    this.#p = {
      ...props,
      sourcesUsed: [...props.sourcesUsed],
      createdAt: new Date(props.createdAt),
      expiresAt: new Date(props.expiresAt),
      feedback: feedback ? { rating: feedback.rating, comment: feedback.comment, at: new Date(feedback.at) } : null,
    };
  }

  /** A new turn: `expiresAt` is set 90 days after `now`, which is what the TTL index uses. */
  static create(input: Omit<AssistantInteractionProps, "expiresAt" | "createdAt" | "feedback"> & { now: Date }): AssistantInteraction {
    const { now, ...rest } = input;
    const expiresAt = new Date(now.getTime() + ASSISTANT_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    return new AssistantInteraction({ ...rest, createdAt: now, expiresAt, feedback: null });
  }

  static restore(props: AssistantInteractionProps): AssistantInteraction {
    return new AssistantInteraction(props);
  }

  get interactionId() { return this.#p.interactionId; }
  get userId() { return this.#p.userId; }
  get role() { return this.#p.role; }
  get question() { return this.#p.question; }
  get answer() { return this.#p.answer; }
  get sourcesUsed(): readonly string[] { return this.#p.sourcesUsed; }
  get nextStepsCount() { return this.#p.nextStepsCount; }
  get createdAt() { return new Date(this.#p.createdAt); }
  get expiresAt() { return new Date(this.#p.expiresAt); }
  get feedback(): AssistantFeedback | null { return this.#p.feedback ? { rating: this.#p.feedback.rating, comment: this.#p.feedback.comment, at: new Date(this.#p.feedback.at) } : null; }

  /** One feedback per answer: giving it again replaces the previous one (the user can change their mind). */
  withFeedback(rating: AssistantFeedbackRating, comment: string | null, at: Date): AssistantInteraction {
    return new AssistantInteraction({ ...this.toProps(), feedback: { rating, comment, at } });
  }

  toProps(): AssistantInteractionProps { return { ...this.#p, sourcesUsed: [...this.#p.sourcesUsed], createdAt: new Date(this.#p.createdAt), expiresAt: new Date(this.#p.expiresAt), feedback: this.feedback }; }

  /** What the owner's history API returns: no internal user id, dates as ISO strings. */
  toJSON() {
    return {
      interactionId: this.#p.interactionId,
      role: this.#p.role,
      question: this.#p.question,
      answer: this.#p.answer,
      sourcesUsed: [...this.#p.sourcesUsed],
      nextStepsCount: this.#p.nextStepsCount,
      createdAt: this.#p.createdAt.toISOString(),
      feedback: this.#p.feedback ? { rating: this.#p.feedback.rating, comment: this.#p.feedback.comment, at: this.#p.feedback.at.toISOString() } : null,
    };
  }
}
