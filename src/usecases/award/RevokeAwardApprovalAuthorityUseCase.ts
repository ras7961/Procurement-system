import { AwardAuthorityNotFoundException } from "@/entities/exceptions";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";
import { requireAuthorityAdministrator } from "./awardAuthorityAdministration";

/** Revokes an authority (once, with a required reason). Same administrative policy as assignment. The record is kept for audit. */
export class RevokeAwardApprovalAuthorityUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly authorities: AwardApprovalAuthorityRepositoryInterface,
    private readonly policy: AwardAuthorityPolicyInterface,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { actingUserId: string; authorityId: string; reason: string }) {
    const actorId = await requireAuthorityAdministrator(this.users, this.roles, this.policy, input?.actingUserId);
    if (typeof input.authorityId !== "string" || !/^\S{1,100}$/.test(input.authorityId)) throw new AwardAuthorityNotFoundException();
    const authority = await this.authorities.findById(input.authorityId);
    if (authority === null) throw new AwardAuthorityNotFoundException();
    const expectedVersion = authority.version;
    authority.revoke(actorId, input.reason, this.now());
    return (await this.authorities.revoke(authority, { expectedVersion })).toJSON(this.now());
  }
}
