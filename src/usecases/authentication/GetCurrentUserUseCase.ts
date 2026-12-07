import { AuthenticationRequiredException, RoleNotFoundException, UserNotFoundException } from "@/entities/exceptions";
import { noCredentialState, type CredentialStateRepositoryInterface } from "@/interfaces/repositories/CredentialStateRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import { toUserResponse, type GetCurrentUserInput, type UserResponseDto } from "./dtos";

/**
 * Returns the authenticated user's current account information.
 *
 * The id comes from a token the HTTP adapter already verified. The account is read again, so a
 * user who was suspended or deactivated after logging in gets AccountInactiveException instead of
 * data. The response is a UserResponseDto and never contains passwordHash.
 */
export class GetCurrentUserUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    /** Stage 11 (optional so existing wiring keeps working): password-change state and session cut-off. */
    private readonly credentials: CredentialStateRepositoryInterface = noCredentialState,
  ) {}

  async execute(input: GetCurrentUserInput): Promise<UserResponseDto> {
    const userId = input?.userId;
    if (typeof userId !== "string" || userId === "") throw new UserNotFoundException();

    const user = await this.users.findById(userId);
    if (user === null) throw new UserNotFoundException();
    user.assertCanAuthenticate();

    const role = await this.roles.findById(user.roleId);
    if (role === null) throw new RoleNotFoundException();

    // Stage 11: a token issued before the last password change/reset is no longer a valid session.
    const state = await this.credentials.get(user.userId);
    if (state.sessionsValidFrom !== null && typeof input.tokenIssuedAt === "number" && input.tokenIssuedAt < Math.floor(state.sessionsValidFrom.getTime() / 1000)) {
      throw new AuthenticationRequiredException();
    }
    return { ...toUserResponse(user, role), ...(state.mustChangePassword ? { mustChangePassword: true as const } : {}) };
  }
}
