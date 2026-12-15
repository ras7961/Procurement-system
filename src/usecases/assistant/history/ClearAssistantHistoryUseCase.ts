import { ASSISTANT_HISTORY_RETENTION_DAYS } from "@/entities/AssistantHistory";
import type { AssistantHistoryRepositoryInterface } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";

/** Stage 27: the signed-in user clears their own saved assistant history. It deletes only that user's turns. */
export class ClearAssistantHistoryUseCase {
  constructor(private readonly history: AssistantHistoryRepositoryInterface) {}

  async execute(input: { actingUserId: string }) {
    const deleted = await this.history.clearForUser(input.actingUserId);
    return { deleted, retentionDays: ASSISTANT_HISTORY_RETENTION_DAYS };
  }
}
