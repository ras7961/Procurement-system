import { ASSISTANT_HISTORY_RETENTION_DAYS } from "@/entities/AssistantHistory";
import type { AssistantHistoryRepositoryInterface } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";

export const DEFAULT_ASSISTANT_HISTORY_LIMIT = 20;

/** Stage 27: the signed-in user's own saved assistant turns, newest first. Never another user's. */
export class GetAssistantHistoryUseCase {
  constructor(private readonly history: AssistantHistoryRepositoryInterface) {}

  async execute(input: { actingUserId: string; limit?: number }) {
    const limit = Number.isInteger(input?.limit) ? Math.max(1, Math.min(input.limit as number, 50)) : DEFAULT_ASSISTANT_HISTORY_LIMIT;
    const interactions = await this.history.listForUser(input.actingUserId, limit);
    return { interactions: interactions.map((i) => i.toJSON()), retentionDays: ASSISTANT_HISTORY_RETENTION_DAYS };
  }
}
