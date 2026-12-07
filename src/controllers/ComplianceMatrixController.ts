import { z } from "zod";
import { COMPLIANCE_DECISIONS, ROW_KINDS } from "@/entities/ComplianceReview";
import type { ComplianceMatrixUseCase } from "@/usecases/compliance/ComplianceMatrixUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parse } from "./contractRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

const review = z.object({
  kind: z.enum(ROW_KINDS, { error: () => "must be requirement or criterion" }),
  index: z.number({ error: () => "must be a number" }).int().min(0).max(1000),
  decision: z.enum(COMPLIANCE_DECISIONS, { error: () => `must be one of: ${COMPLIANCE_DECISIONS.join(", ")}` }),
  note: z.string({ error: () => "must be text" }).trim().max(1000, "must be at most 1000 characters").optional(),
}).strict();

/** controllers.ComplianceMatrixController (Stage 18). Entry needs `bid:read`; the use case applies the bid's own visibility rules and the committee-only review rule. */
export class ComplianceMatrixController {
  constructor(private readonly matrix: ComplianceMatrixUseCase, private readonly guard: AuthorizationGuard, private readonly options: TenderControllerOptions) {}

  getMatrix(request: Request, bidId: string) {
    return this.#run("getComplianceMatrix", false, request, async (userId) => successResponse(200, { matrix: await this.matrix.getMatrix({ actingUserId: userId, bidId }) }, "Compliance matrix retrieved."));
  }
  saveReview(request: Request, bidId: string) {
    return this.#run("saveComplianceReview", true, request, async (userId) => successResponse(200, { review: await this.matrix.reviewRow({ actingUserId: userId, bidId, ...parse(review, await readJsonObject(request)) }) }, "Review saved."));
  }
  async #run(name: string, stateChanging: boolean, request: Request, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      if (stateChanging) assertTrustedOrigin(request, this.options.allowedOrigin());
      return await run((await this.guard.require(request, "bid:read")).user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
