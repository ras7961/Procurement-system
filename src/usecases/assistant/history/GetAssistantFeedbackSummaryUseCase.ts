import type { AssistantFeedbackSummary } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";
import type { AssistantHistoryRepositoryInterface } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

export const DEFAULT_FEEDBACK_WINDOW_DAYS = 30;
export const MAX_FEEDBACK_WINDOW_DAYS = 90;

/**
 * Stage 27: an administrator sees ONLY aggregates of assistant feedback over a window (default 30 days, at most 90): how many answers were
 * rated helpful or not helpful, split by role. No user id, question or answer is ever returned, so this cannot be used to monitor people.
 */
export class GetAssistantFeedbackSummaryUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly history: AssistantHistoryRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { actingUserId: string; days?: number }): Promise<AssistantFeedbackSummary & { since: string }> {
    await this.authorization.execute({ userId: input.actingUserId, permission: "user:manage" });
    const windowDays = Number.isInteger(input?.days) ? Math.max(1, Math.min(input.days as number, MAX_FEEDBACK_WINDOW_DAYS)) : DEFAULT_FEEDBACK_WINDOW_DAYS;
    const since = new Date(this.now().getTime() - windowDays * 24 * 60 * 60 * 1000);
    const counts = await this.history.summary(since);
    return { ...counts, windowDays, since: since.toISOString() };
  }
}
