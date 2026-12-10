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

  async execute(input: { actingUserId: string; userId?: string; userEmail?: string; tenderId: string; expiresAt?: Date | null }) {
    const actorId = await requireAuthorityAdministrator(this.users, this.roles, this.policy, input?.actingUserId);
    const tenderId = typeof input.tenderId === "string" ? input.tenderId.trim() : "";
    const userId = typeof input.userId === "string" ? input.userId.trim() : "";
    const userEmail = typeof input.userEmail === "string" ? input.userEmail.trim().toLowerCase() : "";
    const missing: string[] = [];
    if (!tenderId) missing.push("tenderId is required");
    if (!userId && !userEmail) missing.push("userId or userEmail is required");
    if (userId && userEmail) missing.push("provide either userId or userEmail");
    if (missing.length > 0) throw new InvalidAwardAuthorityDataException(missing);
    if ((userId && !/^\S{1,100}$/.test(userId)) || (userEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail))) throw new InvalidAwardAuthorityDataException(["the official identifier is not valid"]);

    const official = userEmail ? await this.users.findByEmail(userEmail) : await this.users.findById(userId);
    if (official === null) throw new InvalidAwardAuthorityDataException([userEmail ? "no user was found for that email" : "the official does not exist"]);
    if (!official.isActive()) throw new InvalidAwardAuthorityDataException(["the official's account is not active"]);
    const role = await this.roles.findById(official.roleId);
    if (role === null || role.roleName === "Supplier") throw new InvalidAwardAuthorityDataException(["this user cannot hold award approval authority"]);
    if ((await this.tenders.findById(tenderId)) === null) throw new InvalidAwardAuthorityDataException(["the scope is invalid: the tender does not exist"]);

    if ((await this.authorities.findActiveByUserAndTender(official.userId, tenderId)) !== null) throw new DuplicateAwardAuthorityException();
    const authority = AwardApprovalAuthority.assign({ authorityId: this.newId(), userId: official.userId, tenderId, assignedBy: actorId, now: this.now(), expiresAt: input.expiresAt });
    const created = await this.authorities.create(authority); // the unique active key settles any race
    return { ...created.toJSON(this.now()), userEmail: official.email, userFullName: official.fullName, userRoleName: role.roleName };
  }
}
