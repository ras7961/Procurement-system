import { AwardAuthorityNotFoundException, InvalidAwardAuthorityDataException } from "@/entities/exceptions";
import { AWARD_AUTHORITY_STATUSES, type AwardAuthorityStatus } from "@/entities/AwardApprovalAuthority";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

/**
 * Reads authority assignments. Needs the existing `user:manage` permission (Administrator only) as the closest existing
 * administrative permission; whether another reader (the official, a Broker) should see them is an open policy decision.
 */
export class GetAwardApprovalAuthorityUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly authorities: AwardApprovalAuthorityRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getById(input: { actingUserId: string; authorityId: string }) {
    await this.authorization.execute({ userId: input?.actingUserId, permission: "user:manage" });
    if (typeof input.authorityId !== "string" || !/^\S{1,100}$/.test(input.authorityId)) throw new AwardAuthorityNotFoundException();
    const found = await this.authorities.findById(input.authorityId);
    if (found === null) throw new AwardAuthorityNotFoundException();
    return found.toJSON(this.now());
  }

  async list(input: { actingUserId: string; userId?: string; tenderId?: string; status?: AwardAuthorityStatus; limit?: number; skip?: number }) {
    await this.authorization.execute({ userId: input?.actingUserId, permission: "user:manage" });
    if (input.status !== undefined && !(AWARD_AUTHORITY_STATUSES as readonly string[]).includes(input.status)) throw new InvalidAwardAuthorityDataException([`status must be one of: ${AWARD_AUTHORITY_STATUSES.join(", ")}`]);
    const found = await this.authorities.findAll({ userId: input.userId, tenderId: input.tenderId, status: input.status, limit: input.limit, skip: input.skip });
    return { authorities: found.map((a) => a.toJSON(this.now())) };
  }
}
