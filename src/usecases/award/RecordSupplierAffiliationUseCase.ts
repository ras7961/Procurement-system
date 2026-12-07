import { InvalidSupplierAffiliationException } from "@/entities/exceptions";
import { SupplierAffiliation } from "@/entities/SupplierAffiliation";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { SupplierAffiliationRepositoryInterface } from "@/interfaces/repositories/SupplierAffiliationRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";
import { generateId } from "@/shared/utilities/uuid";
import { requireAuthorityAdministrator } from "./awardAuthorityAdministration";

/**
 * Records that a user account is affiliated with a supplier (Stage 6E conflict-of-interest register). INTERNAL: there is no HTTP endpoint.
 * Who may keep this register is an institutional decision; until it is made it is governed by the SAME explicit policy as award
 * authority administration (AwardAuthorityPolicyInterface: closed by default, then only the named users). The affiliated user may hold any
 * role and any account status (a conflict does not disappear when an account is deactivated); both the user and the supplier must exist.
 * The record is append-only and names who recorded it.
 */
export class RecordSupplierAffiliationUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly affiliations: SupplierAffiliationRepositoryInterface,
    private readonly policy: AwardAuthorityPolicyInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
  ) {}

  async execute(input: { actingUserId: string; userId: string; supplierId: string; basis: string }) {
    const actorId = await requireAuthorityAdministrator(this.users, this.roles, this.policy, input?.actingUserId);
    const issues = (["userId", "supplierId"] as const).filter((k) => typeof input[k] !== "string" || !/^\S{1,100}$/.test(input[k])).map((k) => `${k} is required`);
    if (issues.length > 0) throw new InvalidSupplierAffiliationException(issues);
    if ((await this.users.findById(input.userId)) === null) throw new InvalidSupplierAffiliationException(["the user does not exist"]);
    if ((await this.suppliers.findById(input.supplierId)) === null) throw new InvalidSupplierAffiliationException(["the supplier does not exist"]);
    return (await this.affiliations.create(SupplierAffiliation.record({ affiliationId: this.newId(), supplierId: input.supplierId, userId: input.userId, basis: input.basis, recordedBy: actorId, now: this.now() }))).toJSON();
  }
}
