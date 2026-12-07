import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { IncorrectCurrentPasswordException, InvalidNewPasswordException, RoleNotFoundException, TooManyLoginAttemptsException, UserNotFoundException } from "@/entities/exceptions";
import type { CredentialStateRepositoryInterface } from "@/interfaces/repositories/CredentialStateRepositoryInterface";
import type { LoginAttemptRepositoryInterface } from "@/interfaces/repositories/LoginAttemptRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { PasswordServiceInterface } from "@/interfaces/services/PasswordServiceInterface";
import type { TokenServiceInterface } from "@/interfaces/services/TokenServiceInterface";
import { toUserResponse, type UserResponseDto } from "./dtos";
import { LOGIN_ATTEMPT_POLICY, noLoginAttempts } from "./LoginUseCase";
import { PASSWORD_MAX_LENGTH, validateNewPassword } from "./passwordPolicy";

export interface ChangePasswordInput { userId: string; currentPassword: string; newPassword: string }
export interface ChangePasswordResult { user: UserResponseDto; token: string; expiresAt: string }

/**
 * Stage 11 (SRS authentication, ODD User.changePassword): a signed-in user changes THEIR OWN password.
 *  - The current password must be right. Wrong guesses count toward the same per-email lockout as sign-in, so a stolen session cannot be used
 *    to guess the password.
 *  - The new password follows the same length policy as registration and must differ from the current one.
 *  - All other sessions of the account end (sessionsValidFrom), and a fresh session is issued for this one. Any temporary-password flag is cleared.
 *  - The cut-off is stored BEFORE the new hash: if the second write fails, the user is signed out but the old password still works (safe).
 * Never logs: it handles passwords and tokens.
 */
export class ChangePasswordUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly passwords: PasswordServiceInterface,
    private readonly tokens: TokenServiceInterface,
    private readonly credentials: CredentialStateRepositoryInterface,
    private readonly attempts: LoginAttemptRepositoryInterface = noLoginAttempts,
    private readonly now: () => Date = () => new Date(),
    /** Stage 16: told AFTER the password changed. Never throws, never changes the result. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {}

  async execute(input: ChangePasswordInput): Promise<ChangePasswordResult> {
    const current = input?.currentPassword;
    if (typeof current !== "string" || current === "" || current.length > PASSWORD_MAX_LENGTH) throw new IncorrectCurrentPasswordException();
    const issues = validateNewPassword(input.newPassword);
    if (issues.length > 0) throw new InvalidNewPasswordException(issues);

    const user = await this.users.findById(input.userId);
    if (user === null) throw new UserNotFoundException();
    const role = await this.roles.findById(user.roleId);
    if (role === null) throw new RoleNotFoundException();

    const lockedUntil = await this.attempts.getLockedUntil(user.email, this.now());
    if (lockedUntil !== null) throw new TooManyLoginAttemptsException((lockedUntil.getTime() - this.now().getTime()) / 1000);
    if (!(await this.passwords.verify(current, user.passwordHash))) {
      await this.attempts.recordFailure(user.email, this.now(), LOGIN_ATTEMPT_POLICY);
      throw new IncorrectCurrentPasswordException();
    }
    if (input.newPassword === current) throw new InvalidNewPasswordException(["the new password must be different from the current one"]);

    const hash = await this.passwords.hash(input.newPassword);
    await this.credentials.save(user.userId, { mustChangePassword: false, sessionsValidFrom: this.now() });
    user.changePassword(hash);
    await this.users.update(user.userId, { passwordHash: user.passwordHash });
    await this.attempts.reset(user.email);

    const issued = await this.tokens.issue({ userId: user.userId, roleId: role.roleId });
    const at = this.now();
    await this.events.record({ type: "account.password_changed", entityType: "user", entityId: user.userId, discriminator: String(at.getTime()), actorUserId: user.userId, occurredAt: at });
    return { user: toUserResponse(user, role), token: issued.token, expiresAt: issued.expiresAt.toISOString() };
  }
}
