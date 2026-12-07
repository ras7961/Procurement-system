import type { CreateUserAccountUseCase } from "@/usecases/authentication/CreateUserAccountUseCase";
import type { ResetUserPasswordUseCase } from "@/usecases/authentication/ResetUserPasswordUseCase";
import type { UserManagementUseCase } from "@/usecases/user/UserManagementUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";
import { parseCreateUserRequest, parseProfileRequest, parseStatusRequest, parseUserListQuery } from "./userManagementRequests";

/**
 * controllers.UserManagementController: GET/POST /api/users, PATCH /api/users/[id]/status, GET /api/roles. Authentication here, authorization (user:manage /
 * role:manage from the STORED role) in the use cases. State-changing calls check the request origin. The acting user always comes from the session.
 */
export class UserManagementController {
  constructor(
    private readonly management: UserManagementUseCase,
    private readonly createAccount: CreateUserAccountUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions & { allowedOrigin: () => string | null },
    /** Stage 11. Optional so existing wiring keeps working. */
    private readonly resetPasswordUseCase?: ResetUserPasswordUseCase,
  ) {}

  list(request: Request) { return this.#run(request, "listUsers", async (u) => successResponse(200, await this.management.listUsers({ actingUserId: u, ...parseUserListQuery(new URL(request.url).searchParams) }), "Users retrieved.")); }
  roles(request: Request) { return this.#run(request, "listRoles", async (u) => successResponse(200, await this.management.listRoles({ actingUserId: u }), "Roles retrieved.")); }
  create(request: Request) {
    return this.#run(request, "createUser", async (u) => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const user = await this.createAccount.execute({ actingUserId: u, ...parseCreateUserRequest(await readJsonObject(request)) });
      return successResponse(201, { user }, "Account created.");
    });
  }
  changeStatus(request: Request, userId: string) {
    return this.#run(request, "changeUserStatus", async (u) => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const user = await this.management.changeStatus({ actingUserId: u, userId, ...parseStatusRequest(await readJsonObject(request)) });
      return successResponse(200, { user }, "Account status updated.");
    });
  }

  /** PATCH /api/users/[id] (Stage 11): correct a user's name or e-mail. */
  updateProfile(request: Request, userId: string) {
    return this.#run(request, "updateUserProfile", async (u) => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const user = await this.management.updateProfile({ actingUserId: u, userId, ...parseProfileRequest(await readJsonObject(request)) });
      return successResponse(200, { user }, "Account updated.");
    });
  }
  /** POST /api/users/[id]/password-reset (Stage 11): a one-time temporary password, shown once. The body must be empty. */
  resetPassword(request: Request, userId: string) {
    return this.#run(request, "resetUserPassword", async (u) => {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      if (!this.resetPasswordUseCase) throw new Error("password reset is not configured");
      const result = await this.resetPasswordUseCase.execute({ actingUserId: u, userId });
      return successResponse(200, result, "Temporary password created. Show it to the user once; they must change it at their next sign-in.");
    });
  }

  async #run(request: Request, name: string, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      const caller = await this.guard.requireAuthenticated(request);
      return await run(caller.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
