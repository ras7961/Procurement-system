import type { CommitteeAssignmentUseCase } from "@/usecases/evaluation/CommitteeAssignmentUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parseAssignRequest, parseDeadlineRequest, parseDeclarationRequest } from "./evaluationRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.CommitteeAssignmentController (not in the ODD; approved Stage 3 decision 1). Same conventions as the other controllers:
 * origin check on state-changing requests, guard, strict validation, safe no-store responses, user id from the session only.
 */
export class CommitteeAssignmentController {
  constructor(
    private readonly committee: CommitteeAssignmentUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
  ) {}

  /** POST /api/tenders/[id]/committee (Administrator) */
  async assignMember(request: Request, tenderId: string): Promise<Response> {
    try {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAny(request, ["user:manage"]);
      const { evaluatorEmail, evaluatorId } = parseAssignRequest(await readJsonObject(request));
      return successResponse(201, { assignment: await this.committee.assignMember({ actingUserId: caller.user.userId, tenderId, evaluatorEmail, evaluatorId }) }, "Committee member assigned.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "assignMember");
    }
  }

  /** DELETE /api/tenders/[id]/committee/[evaluatorId] (Administrator). The record is kept, marked Removed. */
  async removeMember(request: Request, tenderId: string, evaluatorId: string): Promise<Response> {
    try {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAny(request, ["user:manage"]);
      return successResponse(200, { assignment: await this.committee.removeMember({ actingUserId: caller.user.userId, tenderId, evaluatorId }) }, "Committee member removed.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "removeMember");
    }
  }

  /** PATCH /api/tenders/[id]/committee/[evaluatorId] (Administrator): set or clear the member's evaluation deadline. */
  async setDeadline(request: Request, tenderId: string, evaluatorId: string): Promise<Response> {
    try {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAny(request, ["user:manage"]);
      const { deadline } = parseDeadlineRequest(await readJsonObject(request));
      return successResponse(200, { assignment: await this.committee.setEvaluationDeadline({ actingUserId: caller.user.userId, tenderId, evaluatorId, deadline }) }, "Evaluation deadline saved.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "setDeadline");
    }
  }

  /** GET /api/committee/assignments (the Evaluation Committee member's own assignments) */
  async listMine(request: Request): Promise<Response> {
    try {
      const caller = await this.guard.requireAny(request, ["evaluation:read"]);
      return successResponse(200, await this.committee.listMyAssignments({ actingUserId: caller.user.userId }), "Assignments retrieved.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "listMine");
    }
  }

  /** GET /api/tenders/[id]/committee (Administrator, or the tender's Broker) */
  async listMembers(request: Request, tenderId: string): Promise<Response> {
    try {
      const caller = await this.guard.requireAny(request, ["evaluation:read"]);
      return successResponse(200, await this.committee.listMembers({ actingUserId: caller.user.userId, tenderId }), "Committee retrieved.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "listMembers");
    }
  }

  /** POST /api/tenders/[id]/committee/declaration (the assigned member's own declaration) */
  async declareConflictOfInterest(request: Request, tenderId: string): Promise<Response> {
    try {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAny(request, ["evaluation:manage"]);
      const body = parseDeclarationRequest(await readJsonObject(request));
      return successResponse(200, { assignment: await this.committee.declareConflictOfInterest({ actingUserId: caller.user.userId, tenderId, ...body }) }, "Declaration recorded.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "declareConflictOfInterest");
    }
  }
}
