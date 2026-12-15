import type { AIDecisionSupportUseCase } from "@/usecases/ai/AIDecisionSupportUseCase";
import type { TranslateAnalysisUseCase } from "@/usecases/ai/TranslateAnalysisUseCase";
import { parseAnalysisListQuery, parseAnalysisRequest, parseFollowUpRequest } from "./aiAnalysisRequests";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.AIAnalysisController (ODD). Requests an AI analysis, lists a tender's analyses and reads one. Every operation needs
 * `evaluation:read` (no new permission); the use case applies the tender/committee visibility rules. The user id comes from the
 * session only. There is NO endpoint here that scores, completes, approves or awards: AI is decision support only.
 */
export class AIAnalysisController {
  constructor(
    private readonly aiDecisionSupport: AIDecisionSupportUseCase,
    private readonly translator: TranslateAnalysisUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
  ) {}

  /** POST /api/tenders/[id]/ai-analyses */
  requestAnalysis(request: Request, tenderId: string) {
    return this.#run(request, "requestAnalysis", true, async (userId) => {
      const { analysisType, bidId } = parseAnalysisRequest(await readJsonObject(request));
      return successResponse(201, { analysis: await this.aiDecisionSupport.requestAnalysis({ actingUserId: userId, tenderId, analysisType, bidId }) }, "AI analysis completed. It is AI-generated decision support, not a verified decision.");
    });
  }

  /** POST /api/ai-analyses/[id]/follow-ups (Stage 12): one question about a completed analysis. */
  askFollowUp(request: Request, analysisId: string) {
    return this.#run(request, "askFollowUp", true, async (userId) => {
      const { question } = parseFollowUpRequest(await readJsonObject(request));
      return successResponse(201, { followUp: await this.aiDecisionSupport.askFollowUp({ actingUserId: userId, analysisId, question }) }, "AI answer ready. It is AI-generated decision support, not a verified decision.");
    });
  }

  /** GET /api/tenders/[id]/ai-analyses */
  listTenderAnalyses(request: Request, tenderId: string) {
    return this.#run(request, "listTenderAnalyses", false, async (userId) =>
      successResponse(200, await this.aiDecisionSupport.getTenderAnalyses({ actingUserId: userId, tenderId, ...parseAnalysisListQuery(new URL(request.url).searchParams) }), "AI analyses retrieved."),
    );
  }

  /** GET /api/ai-analyses/[id] */
  getAnalysis(request: Request, analysisId: string) {
    return this.#run(request, "getAnalysis", false, async (userId) =>
      successResponse(200, { analysis: await this.aiDecisionSupport.getAnalysis({ actingUserId: userId, analysisId }) }, "AI analysis retrieved."),
    );
  }

  /** POST /api/ai-analyses/[id]/translate (English → Amharic of a stored analysis). Not stored. */
  translateAnalysis(request: Request, analysisId: string) {
    return this.#run(request, "translateAnalysis", true, async (userId) =>
      successResponse(200, { translation: await this.translator.execute({ actingUserId: userId, analysisId }) }, "Amharic translation ready. The English original is authoritative."),
    );
  }

  async #run(request: Request, name: string, stateChanging: boolean, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      if (stateChanging) assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAny(request, ["evaluation:read"]);
      return await run(caller.user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
