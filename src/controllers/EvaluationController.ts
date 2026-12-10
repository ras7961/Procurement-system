import type { BidEvaluationUseCase } from "@/usecases/evaluation/BidEvaluationUseCase";
import type { ReevaluationUseCase } from "@/usecases/evaluation/ReevaluationUseCase";
import type { EvaluationSetupUseCase } from "@/usecases/evaluation/EvaluationSetupUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import {
  parseCreateEvaluationRequest,
  parseDeliberationRequest,
  parseListEvaluationsRequest,
  parseMethodologyRequest,
  parseOptionalPositiveInteger,
  parseReevaluationRequest,
  parseReportRequest,
  parseScoresRequest,
} from "./evaluationRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.EvaluationController (ODD: createEvaluation, getEvaluation, submitScores, completeEvaluation, getTenderEvaluations)
 * plus the Stage 3 methodology, results and report endpoints. No business rule lives here: each method checks the origin on
 * state-changing requests (CSRF), authenticates and authorizes through the guard, validates the request shape, delegates to a use case,
 * and returns a safe no-store JSON response. The user id always comes from the session, never from the body, query or URL.
 * There is NO endpoint that approves, rejects or awards: that needs the separate endorsing body (see BidEvaluationUseCase).
 */
export class EvaluationController {
  constructor(
    private readonly evaluation: BidEvaluationUseCase,
    private readonly setup: EvaluationSetupUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
    /** Stage 6F. Optional: without it the reevaluation endpoints answer 500 (not configured) and nothing else changes. */
    private readonly reevaluation?: ReevaluationUseCase,
  ) {}

  /** POST /api/evaluations */
  createEvaluation(request: Request) {
    return this.#write(request, "createEvaluation", ["evaluation:manage"], async (userId) => {
      const { bidId } = parseCreateEvaluationRequest(await readJsonObject(request));
      return successResponse(201, { evaluation: await this.evaluation.createEvaluation({ actingUserId: userId, bidId }) }, "Evaluation created.");
    });
  }

  /** PATCH /api/evaluations/[id] */
  submitScores(request: Request, evaluationId: string) {
    return this.#write(request, "submitScores", ["evaluation:manage"], async (userId) => {
      const changes = parseScoresRequest(await readJsonObject(request));
      return successResponse(200, { evaluation: await this.evaluation.submitScores({ actingUserId: userId, evaluationId, changes }) }, "Evaluation updated.");
    });
  }

  /** POST /api/evaluations/[id]/complete */
  completeEvaluation(request: Request, evaluationId: string) {
    return this.#write(request, "completeEvaluation", ["evaluation:manage"], async (userId) =>
      successResponse(200, { evaluation: await this.evaluation.completeEvaluation({ actingUserId: userId, evaluationId }) }, "Evaluation completed."),
    );
  }

  /** GET /api/evaluations?tenderId=... */
  getTenderEvaluations(request: Request) {
    return this.#read(request, "getTenderEvaluations", async (userId) =>
      successResponse(200, await this.evaluation.getTenderEvaluations(parseListEvaluationsRequest(new URL(request.url).searchParams, userId)), "Evaluations retrieved."),
    );
  }

  /** GET /api/evaluations/[id] */
  getEvaluation(request: Request, evaluationId: string) {
    return this.#read(request, "getEvaluation", async (userId) =>
      successResponse(200, { evaluation: await this.evaluation.getEvaluation({ actingUserId: userId, evaluationId }) }, "Evaluation retrieved."),
    );
  }

  /** PUT /api/tenders/[id]/evaluation-setup */
  setMethodology(request: Request, tenderId: string) {
    return this.#write(request, "setMethodology", ["tender:update"], async (userId) => {
      const body = parseMethodologyRequest(await readJsonObject(request));
      return successResponse(200, { methodology: await this.setup.setMethodology({ actingUserId: userId, tenderId, ...body }) }, "Evaluation methodology saved.");
    });
  }

  /** GET /api/tenders/[id]/evaluation-setup */
  getMethodology(request: Request, tenderId: string) {
    return this.#read(request, "getMethodology", async (userId) =>
      successResponse(200, { methodology: await this.setup.getMethodology({ actingUserId: userId, tenderId }) }, "Evaluation methodology retrieved."),
    );
  }

  /** GET /api/tenders/[id]/evaluation-results */
  getResults(request: Request, tenderId: string) {
    return this.#read(request, "getResults", async (userId) =>
      successResponse(200, await this.evaluation.getResults({ actingUserId: userId, tenderId, round: parseOptionalPositiveInteger(new URL(request.url).searchParams, "round") }), "Evaluation results retrieved."),
    );
  }

  /** GET /api/tenders/[id]/committee-progress (Administrator, owning Broker, counted members): counts only, never a score. */
  getProgress(request: Request, tenderId: string) {
    return this.#read(request, "getProgress", async (userId) => successResponse(200, await this.evaluation.getProgress({ actingUserId: userId, tenderId }), "Committee progress retrieved."));
  }

  /** GET /api/tenders/[id]/collective-evaluation (counted members, once every evaluation is complete). */
  getCollectiveSummary(request: Request, tenderId: string) {
    return this.#read(request, "getCollectiveSummary", async (userId) => successResponse(200, await this.evaluation.getCollectiveSummary({ actingUserId: userId, tenderId }), "Collective evaluation retrieved."));
  }

  /** GET /api/tenders/[id]/deliberations */
  listDeliberations(request: Request, tenderId: string) {
    return this.#read(request, "listDeliberations", async (userId) => successResponse(200, await this.evaluation.listDeliberations({ actingUserId: userId, tenderId }), "Deliberation records retrieved."));
  }

  /** POST /api/tenders/[id]/deliberations */
  recordDeliberation(request: Request, tenderId: string) {
    return this.#write(request, "recordDeliberation", ["evaluation:manage"], async (userId) => {
      const body = parseDeliberationRequest(await readJsonObject(request));
      return successResponse(201, { record: await this.evaluation.recordDeliberation({ actingUserId: userId, tenderId, ...body }) }, "Deliberation recorded.");
    });
  }

  /** POST /api/tenders/[id]/evaluation-report */
  submitReport(request: Request, tenderId: string) {
    return this.#write(request, "submitReport", ["evaluation:manage"], async (userId) => {
      const body = parseReportRequest(await readJsonObject(request));
      return successResponse(201, { report: await this.evaluation.submitReport({ actingUserId: userId, tenderId, ...body }) }, "Evaluation report submitted.");
    });
  }

  /** POST /api/tenders/[id]/finalize-evaluation (admin confirms evaluation ended -> report + award approval stage). */
  finalizeEvaluation(request: Request, tenderId: string) {
    return this.#write(request, "finalizeEvaluation", ["user:manage"], async (userId) =>
      successResponse(201, { report: await this.evaluation.finalizeEvaluation({ actingUserId: userId, tenderId }) }, "Evaluation finalized. Tender moved to approval stage."),
    );
  }

  /** GET /api/tenders/[id]/evaluation-report[?version=N]  (the current report unless a version is named) */
  getReport(request: Request, tenderId: string) {
    return this.#read(request, "getReport", async (userId) =>
      successResponse(200, { report: await this.evaluation.getReport({ actingUserId: userId, tenderId, version: parseOptionalPositiveInteger(new URL(request.url).searchParams, "version") }) }, "Evaluation report retrieved."),
    );
  }

  /** POST /api/awards/[id]/reevaluation  (Stage 6F; empty body). 201 when started, 200 when it had already been started. */
  initiateReevaluation(request: Request, awardId: string) {
    return this.#write(request, "initiateReevaluation", ["evaluation:manage"], async (userId) => {
      parseReevaluationRequest(await readJsonObject(request));
      if (!this.reevaluation) throw new Error("reevaluation is not configured");
      const { reevaluation, created } = await this.reevaluation.initiate({ actingUserId: userId, awardId });
      return successResponse(created ? 201 : 200, { reevaluation }, created ? "Reevaluation started." : "Reevaluation already started.");
    });
  }

  /** GET /api/tenders/[id]/reevaluations  (Stage 6F) */
  listReevaluations(request: Request, tenderId: string) {
    return this.#read(request, "listReevaluations", async (userId) => {
      if (!this.reevaluation) throw new Error("reevaluation is not configured");
      return successResponse(200, await this.reevaluation.list({ actingUserId: userId, tenderId }), "Reevaluations retrieved.");
    });
  }

  async #write(request: Request, name: string, permissions: Parameters<AuthorizationGuard["requireAny"]>[1], run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAny(request, permissions);
      return await run(caller.user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }

  async #read(request: Request, name: string, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      const caller = await this.guard.requireAny(request, ["evaluation:read"]);
      return await run(caller.user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
