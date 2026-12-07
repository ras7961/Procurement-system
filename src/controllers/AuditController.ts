import type { AuditTrailUseCase } from "@/usecases/audit/AuditTrailUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parseAuditListQuery } from "./auditRequests";
import type { TenderControllerOptions } from "./TenderController";

/** controllers.AuditController: GET /api/audit-events (Administrator, user:manage). Read-only: the trail cannot be changed through the API. */
export class AuditController {
  constructor(private readonly trail: AuditTrailUseCase, private readonly guard: AuthorizationGuard, private readonly options: TenderControllerOptions) {}

  async list(request: Request): Promise<Response> {
    try {
      const caller = await this.guard.requireAuthenticated(request);
      const result = await this.trail.list({ actingUserId: caller.userId, ...parseAuditListQuery(new URL(request.url).searchParams) });
      return successResponse(200, result, "Audit events retrieved.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "listAuditEvents");
    }
  }
}
