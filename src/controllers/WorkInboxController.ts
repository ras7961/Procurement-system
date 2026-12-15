import type { GetWorkInboxUseCase } from "@/usecases/work/GetWorkInboxUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.WorkInboxController: what is awaiting the signed-in user's action. Read-only (GET only), so no origin check is needed. The use case
 * reads the role from storage; the request can never name a user, role or scope.
 */
export class WorkInboxController {
  constructor(
    private readonly inbox: GetWorkInboxUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
  ) {}

  getWork(request: Request) {
    return this.#run(request);
  }

  async #run(request: Request): Promise<Response> {
    try {
      const caller = await this.guard.requireAuthenticated(request);
      return successResponse(200, await this.inbox.execute({ actingUserId: caller.userId }), "Work inbox retrieved.");
    } catch (error) {
      return errorResponse(error, this.options.logger, "getWorkInbox");
    }
  }
}
