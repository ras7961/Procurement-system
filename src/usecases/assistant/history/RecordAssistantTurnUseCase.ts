import { AssistantInteraction, MAX_ASSISTANT_ANSWER_LENGTH, MAX_ASSISTANT_QUESTION_LENGTH, MAX_ASSISTANT_SOURCES, MAX_ASSISTANT_SOURCE_LENGTH } from "@/entities/AssistantHistory";
import type { AssistantHistoryRepositoryInterface } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";

export interface RecordAssistantTurnInput {
  actingUserId: string;
  roleName: string;
  question: string;
  answer: string;
  sourcesUsed: readonly string[];
  nextStepsCount: number;
}

/**
 * Stage 27: saves what the assistant just answered for the signed-in user, so the user can see it again (for 90 days), rate it, or clear it.
 *
 * This is NOT a decision record: it is never read by the workflow, evaluation or award rules. An empty answer is not saved (nothing to show),
 * and a storage failure must never lose the answer the user is looking at, so the caller treats this as best-effort.
 */
export class RecordAssistantTurnUseCase {
  constructor(
    private readonly history: AssistantHistoryRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
  ) {}

  async execute(input: RecordAssistantTurnInput): Promise<{ interactionId: string | null }> {
    const question = typeof input?.question === "string" ? input.question.trim().slice(0, MAX_ASSISTANT_QUESTION_LENGTH) : "";
    const answer = typeof input?.answer === "string" ? input.answer.trim().slice(0, MAX_ASSISTANT_ANSWER_LENGTH) : "";
    if (question === "" || answer === "") return { interactionId: null };
    const sourcesUsed = (Array.isArray(input.sourcesUsed) ? input.sourcesUsed : [])
      .filter((s): s is string => typeof s === "string" && s.trim() !== "")
      .map((s) => s.trim().slice(0, MAX_ASSISTANT_SOURCE_LENGTH))
      .slice(0, MAX_ASSISTANT_SOURCES);
    const nextStepsCount = Number.isInteger(input.nextStepsCount) ? Math.max(0, Math.min(10, input.nextStepsCount)) : 0;
    const interaction = AssistantInteraction.create({
      interactionId: this.newId(),
      userId: input.actingUserId,
      role: input.roleName,
      question,
      answer,
      sourcesUsed,
      nextStepsCount,
      now: this.now(),
    });
    await this.history.record(interaction);
    return { interactionId: interaction.interactionId };
  }
}
