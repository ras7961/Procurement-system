import { RoleNotFoundException, UnauthorizedAccessException, UserNotFoundException } from "@/entities/exceptions";
import type { CredentialStateRepositoryInterface } from "@/interfaces/repositories/CredentialStateRepositoryInterface";
import type { LoginAttemptRepositoryInterface } from "@/interfaces/repositories/LoginAttemptRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { PasswordGeneratorInterface } from "@/interfaces/services/PasswordGeneratorInterface";
import type { PasswordServiceInterface } from "@/interfaces/services/PasswordServiceInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { noLoginAttempts } from "./LoginUseCase";

export interface ResetUserPasswordInput { actingUserId: string; userId: string }
export interface ResetUserPasswordResult { userId: string; temporaryPassword: string }

/**
 * Stage 11: an Administrator ("user:manage") resets another user's forgotten password. There is no e-mail in this system, so the administrator
 * gets a one-time, random TEMPORARY password to pass to the user in person or by a trusted channel. It is shown once and never stored in
 * readable form. The user must change it at their first sign-in (mustChangePassword), every existing session of the account ends, and any
 * sign-in lockout is cleared.
 * Same limits as the other administrator account operations: not your own account (use change password) and not another Administrator.
 * Never logs: it handles passwords.
 */
export class ResetUserPasswordUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly passwords: PasswordServiceInterface,
    private readonly generator: PasswordGeneratorInterface,
    private readonly credentials: CredentialStateRepositoryInterface,
    private readonly attempts: LoginAttemptRepositoryInterface = noLoginAttempts,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: ResetUserPasswordInput): Promise<ResetUserPasswordResult> {
    const actor = await this.authorization.execute({ userId: input?.actingUserId, permission: "user:manage" });
    const target = await this.users.findById(input.userId);
    if (target === null) throw new UserNotFoundException();
    const role = await this.roles.findById(target.roleId);
    if (role === null) throw new RoleNotFoundException();
    if (target.userId === actor.user.userId || role.roleName === "Administrator") throw new UnauthorizedAccessException();

    const temporaryPassword = this.generator.generate();
    const hash = await this.passwords.hash(temporaryPassword);
    await this.credentials.save(target.userId, { mustChangePassword: true, sessionsValidFrom: this.now() });
    target.changePassword(hash);
    await this.users.update(target.userId, { passwordHash: target.passwordHash });
    await this.attempts.reset(target.email);
    return { userId: target.userId, temporaryPassword };
  }
}
