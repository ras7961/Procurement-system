import type { ProcurementInsightsUseCase } from "@/usecases/insights/ProcurementInsightsUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import type { TenderControllerOptions } from "./TenderController";

/** controllers.InsightsController (Stage 18): read-only price insights and contract delay risk for Administrators and Brokers. */
export class InsightsController {
  constructor(private readonly insights: ProcurementInsightsUseCase, private readonly guard: AuthorizationGuard, private readonly options: TenderControllerOptions) {}

  priceInsights(request: Request, tenderId: string) {
    return this.#run("priceInsights", async () => successResponse(200, await this.insights.priceInsights({ actingUserId: (await this.guard.require(request, "bid:read")).user.userId, tenderId }), "Price insights retrieved."));
  }
  delayRisks(request: Request) {
    return this.#run("delayRisks", async () => successResponse(200, await this.insights.delayRisks({ actingUserId: (await this.guard.require(request, "contract:read")).user.userId }), "Delay risks retrieved."));
  }
  async #run(name: string, run: () => Promise<Response>): Promise<Response> {
    try { return await run(); } catch (error) { return errorResponse(error, this.options.logger, name); }
  }
}
