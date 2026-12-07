import { UnauthorizedAccessException } from "@/entities/exceptions";
import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";

/**
 * Shared by Assign and Revoke: the acting user must exist, be Active, have a role record, and be allowed by the
 * AwardAuthorityPolicyInterface. Every failure is the same 403 (fail closed, nothing about WHY is revealed). The policy is a port
 * because the project has not decided who may administer award approval authority.
 */
export async function requireAuthorityAdministrator(users: UserRepositoryInterface, roles: RoleRepositoryInterface, policy: AwardAuthorityPolicyInterface, actingUserId: unknown): Promise<string> {
  if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
  const user = await users.findById(actingUserId);
  if (user === null || !user.isActive()) throw new UnauthorizedAccessException();
  const role = await roles.findById(user.roleId);
  if (role === null) throw new UnauthorizedAccessException();
  if ((await policy.canAdministerAuthority({ userId: user.userId, roleName: role.roleName })) !== true) throw new UnauthorizedAccessException();
  return user.userId;
}
