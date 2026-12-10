import { AwardAuthorityNotFoundException, InvalidAwardAuthorityDataException } from "@/entities/exceptions";
import { AWARD_AUTHORITY_STATUSES, type AwardAuthorityStatus } from "@/entities/AwardApprovalAuthority";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

/**
 * Reads authority assignments. Needs the existing `user:manage` permission (Administrator only) as the closest existing
 * administrative permission; whether another reader (the official, a Broker) should see them is an open policy decision.
 */
export class GetAwardApprovalAuthorityUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly authorities: AwardApprovalAuthorityRepositoryInterface,
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getById(input: { actingUserId: string; authorityId: string }) {
    await this.authorization.execute({ userId: input?.actingUserId, permission: "user:manage" });
    if (typeof input.authorityId !== "string" || !/^\S{1,100}$/.test(input.authorityId)) throw new AwardAuthorityNotFoundException();
    const found = await this.authorities.findById(input.authorityId);
    if (found === null) throw new AwardAuthorityNotFoundException();
    return this.#enrich(found.toJSON(this.now()));
  }

  async list(input: { actingUserId: string; userId?: string; tenderId?: string; status?: AwardAuthorityStatus; limit?: number; skip?: number }) {
    await this.authorization.execute({ userId: input?.actingUserId, permission: "user:manage" });
    if (input.status !== undefined && !(AWARD_AUTHORITY_STATUSES as readonly string[]).includes(input.status)) throw new InvalidAwardAuthorityDataException([`status must be one of: ${AWARD_AUTHORITY_STATUSES.join(", ")}`]);
    const found = await this.authorities.findAll({ userId: input.userId, tenderId: input.tenderId, status: input.status, limit: input.limit, skip: input.skip });
    const rows = await Promise.all(found.map((a) => this.#enrich(a.toJSON(this.now()))));
    return { authorities: rows };
  }

  async #enrich(row: { authorityId: string; userId: string; scope: { type: string; tenderId: string }; [k: string]: unknown }) {
    const [user, tender] = await Promise.all([this.users.findById(row.userId), row.scope.type === "Tender" ? this.tenders.findById(row.scope.tenderId) : Promise.resolve(null)]);
    const role = user ? await this.roles.findById(user.roleId) : null;
    return { ...row, userEmail: user?.email ?? null, userFullName: user?.fullName ?? null, userRoleName: role?.roleName ?? null, tenderTitle: tender?.title ?? null };
  }
}
