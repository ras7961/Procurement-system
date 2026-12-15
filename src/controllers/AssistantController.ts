import { z } from "zod";
import { MAX_TRANSLATION_TEXT_LENGTH } from "@/entities/AITranslation";
import { MAX_HISTORY_MESSAGES, MAX_HISTORY_MESSAGE_LENGTH, type AssistantUseCase } from "@/usecases/assistant/AssistantUseCase";
import type { ClearAssistantHistoryUseCase } from "@/usecases/assistant/history/ClearAssistantHistoryUseCase";
import type { GetAssistantFeedbackSummaryUseCase } from "@/usecases/assistant/history/GetAssistantFeedbackSummaryUseCase";
import type { GetAssistantHistoryUseCase } from "@/usecases/assistant/history/GetAssistantHistoryUseCase";
import type { RecordAssistantFeedbackUseCase } from "@/usecases/assistant/history/RecordAssistantFeedbackUseCase";
import type { RecordAssistantTurnUseCase } from "@/usecases/assistant/history/RecordAssistantTurnUseCase";
import type { TranslateAssistantAnswerUseCase } from "@/usecases/ai/TranslateAssistantAnswerUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parse } from "./contractRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

const id = z.string({ error: () => "must be a string" }).trim().min(1).max(100).regex(/^\S+$/, "must not contain spaces");
const getQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).optional() }).strict();
const turn = z.object({ role: z.enum(["user", "assistant"], { error: () => "must be user or assistant" }), text: z.string({ error: () => "must be text" }).trim().min(1, "is empty").max(MAX_HISTORY_MESSAGE_LENGTH, `must be at most ${MAX_HISTORY_MESSAGE_LENGTH} characters`) }).strict();
const ask = z.object({ history: z.array(turn).max(MAX_HISTORY_MESSAGES, `at most ${MAX_HISTORY_MESSAGES} earlier messages`).optional(), question: z.string({ error: () => "must be text" }).trim().min(3, "is too short").max(500, "must be at most 500 characters"), tenderId: id.optional(), bidId: id.optional() }).strict();
const translate = z.object({ text: z.string({ error: () => "must be text" }).trim().min(1, "is empty").max(MAX_TRANSLATION_TEXT_LENGTH, `must be at most ${MAX_TRANSLATION_TEXT_LENGTH} characters`) }).strict();
const feedbackBody = z.object({ interactionId: id, rating: z.enum(["helpful", "not_helpful"], { error: () => "must be helpful or not_helpful" }), comment: z.string({ error: () => "must be text" }).trim().max(500, "must be at most 500 characters").optional() }).strict();
const summaryQuery = z.object({ days: z.coerce.number().int().min(1).max(90).optional() }).strict();

/**
 * controllers.AssistantController (Stage 18/27): the AI assistant and its per-user history.
 *
 * The user always comes from the session; the screen can never name another user. A turn is saved for that user only (90 days, clearable,
 * rateable) and the answer carries its id so the screen can send feedback. Saving is best-effort: a storage problem never hides the answer the
 * user is reading. Feedback aggregates are administrator-only and contain counts, never a user, question or answer.
 */
export class AssistantController {
  constructor(
    private readonly assistant: AssistantUseCase,
    private readonly translateAnswer: TranslateAssistantAnswerUseCase,
    private readonly recordTurn: RecordAssistantTurnUseCase,
    private readonly readHistory: GetAssistantHistoryUseCase,
    private readonly clearSaved: ClearAssistantHistoryUseCase,
    private readonly rate: RecordAssistantFeedbackUseCase,
    private readonly summarise: GetAssistantFeedbackSummaryUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
  ) {}

  ask(request: Request) {
    return this.#run("askAssistant", async () => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.require(request, "tender:read");
      const body = parse(ask, await readJsonObject(request));
      const answer = await this.assistant.ask({ actingUserId: caller.user.userId, ...body });
      let interactionId: string | null = null;
      try {
        interactionId = (await this.recordTurn.execute({
          actingUserId: caller.user.userId,
          roleName: caller.user.roleName,
          question: body.question,
          answer: answer.answer,
          sourcesUsed: answer.sourcesUsed,
          nextStepsCount: answer.nextSteps.length,
        })).interactionId;
      } catch (error) {
        this.options.logger?.logError("Could not save the assistant turn", error, { operation: "askAssistant" });
      }
      return successResponse(200, interactionId === null ? answer : { ...answer, interactionId }, "AI answer ready. It is advisory and can be wrong.");
    });
  }

  /** POST /api/assistant/translate (English → Amharic of an answer the user just saw). Not stored. */
  translate(request: Request) {
    return this.#run("translateAssistant", async () => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.require(request, "tender:read");
      const { text } = parse(translate, await readJsonObject(request));
      return successResponse(200, await this.translateAnswer.execute({ actingUserId: caller.user.userId, text }), "Amharic translation ready. The English original is authoritative.");
    });
  }

  /** GET /api/assistant/history — the signed-in user's own saved turns (never another user's). */
  history(request: Request) {
    return this.#run("assistantHistory", async () => {
      const caller = await this.guard.requireAuthenticated(request);
      const { limit } = parse(getQuery, Object.fromEntries(new URL(request.url).searchParams));
      return successResponse(200, await this.readHistory.execute({ actingUserId: caller.userId, limit }), "Assistant history retrieved.");
    });
  }

  /** DELETE /api/assistant/history — the signed-in user clears their own saved turns. */
  clearHistory(request: Request) {
    return this.#run("clearAssistantHistory", async () => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAuthenticated(request);
      return successResponse(200, await this.clearSaved.execute({ actingUserId: caller.userId }), "Assistant history cleared.");
    });
  }

  /** POST /api/assistant/feedback — rate one of the caller's OWN saved answers. */
  feedback(request: Request) {
    return this.#run("assistantFeedback", async () => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAuthenticated(request);
      const body = parse(feedbackBody, await readJsonObject(request));
      return successResponse(200, await this.rate.execute({ actingUserId: caller.userId, ...body }), "Thank you. Your feedback was saved.");
    });
  }

  /** GET /api/assistant/feedback/summary — administrator-only aggregates (counts only; no user, question or answer). */
  feedbackSummary(request: Request) {
    return this.#run("assistantFeedbackSummary", async () => {
      const caller = await this.guard.requireAuthenticated(request);
      const { days } = parse(summaryQuery, Object.fromEntries(new URL(request.url).searchParams));
      return successResponse(200, await this.summarise.execute({ actingUserId: caller.userId, days }), "Assistant feedback summary retrieved.");
    });
  }

  async #run(operation: string, run: () => Promise<Response>): Promise<Response> {
    try { return await run(); } catch (error) { return errorResponse(error, this.options.logger, operation); }
  }
}
