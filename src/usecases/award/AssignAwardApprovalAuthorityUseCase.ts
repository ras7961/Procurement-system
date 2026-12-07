import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { DuplicateAwardAuthorityException, InvalidAwardAuthorityDataException } from "@/entities/exceptions";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";
import { generateId } from "@/shared/utilities/uuid";
import { requireAuthorityAdministrator } from "./awardAuthorityAdministration";

/**
 * Assigns scoped award approval authority to an existing, active, non-Supplier official for ONE existing tender.
 *
 * Who may assign is a POLICY DECISION (AwardAuthorityPolicyInterface); the closed policy is wired until it is made.
 * Refused: an unknown or inactive official, a Supplier (a bidder can never approve awards), self-assignment, an unknown tender,
 * a past expiry, and a second ACTIVE authority for the same official and tender (an expired one must be revoked first).
 * The assignment is recorded in the authority's own event history (assigner, time, target, scope, expiry).
 */
export class AssignAwardApprovalAuthorityUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly authorities: AwardApprovalAuthorityRepositoryInterface,
    private readonly policy: AwardAuthorityPolicyInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
  ) {}

  async execute(input: { actingUserId: string; userId: string; tenderId: string; expiresAt?: Date | null }) {
    const actorId = await requireAuthorityAdministrator(this.users, this.roles, this.policy, input?.actingUserId);
    const ids = (["userId", "tenderId"] as const).filter((k) => typeof input[k] !== "string" || !/^\S{1,100}$/.test(input[k]));
    if (ids.length > 0) throw new InvalidAwardAuthorityDataException(ids.map((k) => `${k} is required`));

    const official = await this.users.findById(input.userId);
    if (official === null) throw new InvalidAwardAuthorityDataException(["the official does not exist"]);
    if (!official.isActive()) throw new InvalidAwardAuthorityDataException(["the official's account is not active"]);
    const role = await this.roles.findById(official.roleId);
    if (role === null || role.roleName === "Supplier") throw new InvalidAwardAuthorityDataException(["this user cannot hold award approval authority"]);
    if ((await this.tenders.findById(input.tenderId)) === null) throw new InvalidAwardAuthorityDataException(["the scope is invalid: the tender does not exist"]);

    if ((await this.authorities.findActiveByUserAndTender(official.userId, input.tenderId)) !== null) throw new DuplicateAwardAuthorityException();
    const authority = AwardApprovalAuthority.assign({ authorityId: this.newId(), userId: official.userId, tenderId: input.tenderId, assignedBy: actorId, now: this.now(), expiresAt: input.expiresAt });
    return (await this.authorities.create(authority)).toJSON(this.now()); // the unique active key settles any race
  }
}
