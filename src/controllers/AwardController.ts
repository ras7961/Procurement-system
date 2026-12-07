import { AWARD_STATUSES, type AwardStatus } from "@/entities/Award";
import type { DecideAwardUseCase } from "@/usecases/award/DecideAwardUseCase";
import type { GetAwardUseCase } from "@/usecases/award/GetAwardUseCase";
import type { ListAwardsUseCase } from "@/usecases/award/ListAwardsUseCase";
import { ApiRequestException, errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parseAwardDecision } from "./awardDecisionRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.AwardController. READS (Stage 6B): `evaluation:read` (existing permission; scope rules in the use cases); awards are not
 * exposed to Suppliers. DECISIONS (Stage 6C): POST approve / reject / return. These need NO role permission: they require an
 * authenticated session, and DecideAwardUseCase requires a valid Stage 6A authority for the award's tender plus separation of duties.
 * The body holds only a justification; the decision-maker is always the session user. There is NO award-creation endpoint (awards are
 * prepared internally) and nothing here sets a tender to Awarded except through the approval use case.
 */
export class AwardController {
  constructor(
    private readonly getAward: GetAwardUseCase,
    private readonly listAwards: ListAwardsUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
    private readonly decide?: DecideAwardUseCase,
  ) {}

  /** GET /api/awards?tenderId=&selectedSupplierId=&status=&limit=&skip= */
  list(request: Request) {
    return this.#run(request, "listAwards", async (actingUserId) => {
      const q = new URL(request.url).searchParams;
      const id = (name: string) => {
        const v = q.get(name);
        if (v === null) return undefined;
        if (!/^\S{1,100}$/.test(v)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} is not valid.`);
        return v;
      };
      const status = q.get("status");
      if (status !== null && !(AWARD_STATUSES as readonly string[]).includes(status)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: status must be one of: ${AWARD_STATUSES.join(", ")}.`);
      const numbers: { limit?: number; skip?: number } = {};
      for (const [name, min, max] of [["limit", 1, 100], ["skip", 0, 1_000_000]] as const) {
        const t = q.get(name);
        if (t === null) continue;
        const v = Number(t);
        if (t.trim() === "" || !Number.isInteger(v) || v < min || v > max) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} must be a whole number from ${min} to ${max}.`);
        numbers[name] = v;
      }
      return successResponse(200, await this.listAwards.execute({ actingUserId, tenderId: id("tenderId"), selectedSupplierId: id("selectedSupplierId"), status: (status ?? undefined) as AwardStatus | undefined, ...numbers }), "Awards retrieved.");
    });
  }

  /** GET /api/awards/[id] */
  get(request: Request, awardId: string) {
    return this.#run(request, "getAward", async (actingUserId) => successResponse(200, { award: await this.getAward.execute({ actingUserId, awardId }) }, "Award retrieved."));
  }

  /** POST /api/awards/[id]/approve   body: { justification } */
  approve(request: Request, awardId: string) { return this.#decide(request, awardId, "approveAward", "approve"); }
  /** POST /api/awards/[id]/reject   body: { justification } */
  reject(request: Request, awardId: string) { return this.#decide(request, awardId, "rejectAward", "reject"); }
  /** POST /api/awards/[id]/return   body: { justification } */
  returnForReevaluation(request: Request, awardId: string) { return this.#decide(request, awardId, "returnAward", "returnForReevaluation"); }

  async #decide(request: Request, awardId: string, name: string, action: "approve" | "reject" | "returnForReevaluation"): Promise<Response> {
    try {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAuthenticated(request);
      if (!this.decide) throw new Error("award decisions are not configured");
      const { justification } = parseAwardDecision(await readJsonObject(request));
      const result = await this.decide[action]({ actingUserId: caller.userId, awardId, justification });
      return successResponse(200, result, "Award decision recorded.");
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }

  async #run(request: Request, name: string, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      const caller = await this.guard.requireAny(request, ["evaluation:read"]);
      return await run(caller.user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
