import { InvalidUserStatusTransitionException, UnauthorizedAccessException, UserNotFoundException } from "@/entities/exceptions";
import { USER_STATUSES, type User, type UserStatus } from "@/entities/User";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { toUserResponse, type UserResponseDto } from "@/usecases/authentication/dtos";

export const MAX_USER_PAGE_SIZE = 100;
export const DEFAULT_USER_PAGE_SIZE = 20;

export interface ListUsersInput { actingUserId: string; status?: readonly UserStatus[]; roleName?: string; search?: string; limit?: number; skip?: number }
export interface ChangeUserStatusInput { actingUserId: string; userId: string; status: UserStatus }
export interface UpdateUserProfileInput { actingUserId: string; userId: string; fullName?: string; email?: string }
export interface RoleSummaryDto { roleName: string; description: string; permissions: string[] }

/**
 * Account management for the Administrator (SRS UC-02, ODD UserManagementUseCase area): view and search accounts, approve a Pending account and
 * activate / deactivate / suspend through the User entity's own status rules. Creating accounts is CreateUserAccountUseCase; this class adds no new role,
 * permission or password operation.
 *
 * Decisions taken here (conservative, documented in the README; none grants anything):
 *  - Needs "user:manage", read from the STORED role on every call.
 *  - An administrator cannot change their OWN account status (no self lock-out, no self-escalation), and no account with the Administrator role can be
 *    changed through this operation (a second administrator cannot be locked out by another).
 *  - Changing the ROLE of an existing account is NOT offered: a supplier with a profile or bids would be orphaned, which is a policy decision the
 *    approved documents do not make. Roles are chosen when an account is created.
 *  - Listings are filtered in memory from the repository's findAll() (the interface has no paging); results are capped per page.
 *  - Responses are UserResponseDto only: never a password hash.
 */
export class UserManagementUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
  ) {}

  async listUsers(input: ListUsersInput): Promise<{ users: UserResponseDto[]; total: number; limit: number; skip: number }> {
    await this.#authorize(input?.actingUserId, "user:manage");
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_USER_PAGE_SIZE), 1), MAX_USER_PAGE_SIZE);
    const skip = Math.max(Math.trunc(input.skip ?? 0), 0);
    const roleById = new Map((await this.roles.findAll()).map((r) => [r.roleId, r]));
    const needle = input.search?.trim().toLowerCase() ?? "";
    const all = (await this.users.findAll())
      .filter((u) => input.status === undefined || input.status.length === 0 || input.status.includes(u.status))
      .filter((u) => input.roleName === undefined || roleById.get(u.roleId)?.roleName === input.roleName)
      .filter((u) => needle === "" || u.fullName.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.userId.localeCompare(b.userId));
    const page = all.slice(skip, skip + limit).flatMap((u) => { const r = roleById.get(u.roleId); return r ? [toUserResponse(u, r)] : []; });
    return { users: page, total: all.length, limit, skip };
  }

  async changeStatus(input: ChangeUserStatusInput): Promise<UserResponseDto> {
    const actor = await this.#authorize(input?.actingUserId, "user:manage");
    if (!(USER_STATUSES as readonly unknown[]).includes(input.status)) throw new InvalidUserStatusTransitionException("Unknown", String(input.status));
    const target = await this.users.findById(input.userId);
    if (target === null) throw new UserNotFoundException();
    const targetRole = await this.roles.findById(target.roleId);
    if (targetRole === null) throw new UnauthorizedAccessException();
    if (target.userId === actor.user.userId || targetRole.roleName === "Administrator") throw new UnauthorizedAccessException();
    if (target.status === input.status) return toUserResponse(target, targetRole);
    this.#apply(target, input.status);
    const saved = await this.users.updateStatus(target.userId, target.status);
    return toUserResponse(saved, targetRole);
  }

  /**
   * Stage 11: the Administrator corrects a user's name or e-mail (the entity validates both; a taken e-mail is refused as a duplicate).
   * Same limits as changeStatus, except that an Administrator may edit their OWN profile: no other Administrator's, and the role never changes here.
   * The e-mail is what signs the user in, so a changed e-mail changes the sign-in name from then on; sessions stay valid (they follow the user id).
   */
  async updateProfile(input: UpdateUserProfileInput): Promise<UserResponseDto> {
    const actor = await this.#authorize(input?.actingUserId, "user:manage");
    const target = await this.users.findById(input.userId);
    if (target === null) throw new UserNotFoundException();
    const targetRole = await this.roles.findById(target.roleId);
    if (targetRole === null) throw new UnauthorizedAccessException();
    if (targetRole.roleName === "Administrator" && target.userId !== actor.user.userId) throw new UnauthorizedAccessException();
    target.updateProfile({ ...(input.fullName !== undefined ? { fullName: input.fullName } : {}), ...(input.email !== undefined ? { email: input.email } : {}) });
    const saved = await this.users.update(target.userId, { fullName: target.fullName, email: target.email });
    return toUserResponse(saved, targetRole);
  }

  /** Read-only list of the four approved roles and their permissions (role:manage). Permissions are never edited here. */
  async listRoles(input: { actingUserId: string }): Promise<{ roles: RoleSummaryDto[] }> {
    await this.#authorize(input?.actingUserId, "role:manage");
    const roles = await this.roles.findAll();
    return { roles: roles.map((r) => ({ roleName: r.roleName, description: r.description, permissions: [...r.getPermissions()] })).sort((a, b) => a.roleName.localeCompare(b.roleName)) };
  }

  #apply(user: User, to: UserStatus): void {
    if (user.status === "Pending" && to === "Active") user.approve();
    else if (to === "Active") user.activate();
    else if (to === "Suspended") user.suspend();
    else if (to === "Inactive") user.deactivate();
    else throw new InvalidUserStatusTransitionException(user.status, to);
  }

  async #authorize(actingUserId: unknown, permission: "user:manage" | "role:manage") {
    return this.authorization.execute({ userId: actingUserId as string, permission });
  }
}
