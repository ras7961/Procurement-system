import { z } from "zod";
import { MAX_HISTORY_MESSAGES, MAX_HISTORY_MESSAGE_LENGTH, type AssistantUseCase } from "@/usecases/assistant/AssistantUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parse } from "./contractRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

const id = z.string({ error: () => "must be a string" }).trim().min(1).max(100).regex(/^\S+$/, "must not contain spaces");
const turn = z.object({ role: z.enum(["user", "assistant"], { error: () => "must be user or assistant" }), text: z.string({ error: () => "must be text" }).trim().min(1, "is empty").max(MAX_HISTORY_MESSAGE_LENGTH, `must be at most ${MAX_HISTORY_MESSAGE_LENGTH} characters`) }).strict();
const ask = z.object({ history: z.array(turn).max(MAX_HISTORY_MESSAGES, `at most ${MAX_HISTORY_MESSAGES} earlier messages`).optional(), question: z.string({ error: () => "must be text" }).trim().min(3, "is too short").max(500, "must be at most 500 characters"), tenderId: id.optional(), bidId: id.optional() }).strict();

/** controllers.AssistantController (Stage 18): one POST that answers a question for the signed-in user. The user comes from the session only; the answer is never stored. */
export class AssistantController {
  constructor(private readonly assistant: AssistantUseCase, private readonly guard: AuthorizationGuard, private readonly options: TenderControllerOptions) {}

  ask(request: Request) {
    return this.#run(async () => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.require(request, "tender:read");
      return successResponse(200, await this.assistant.ask({ actingUserId: caller.user.userId, ...parse(ask, await readJsonObject(request)) }), "AI answer ready. It is advisory and can be wrong.");
    });
  }
  async #run(run: () => Promise<Response>): Promise<Response> {
    try { return await run(); } catch (error) { return errorResponse(error, this.options.logger, "askAssistant"); }
  }
}
