import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";

/**
 * Stage 6E: the supported way to OPEN award-authority administration. Only the specific user accounts named by the institution in the
 * operational configuration (AWARD_AUTHORITY_ADMIN_USER_IDS) may assign or revoke award approval authority.
 *
 *   - It is an allow-list of PEOPLE, not of roles: being an Administrator (or anything else) confers nothing, and `user:manage` is not used.
 *   - An empty list (the default, and what any malformed configuration produces) refuses everybody: the policy stays CLOSED.
 *   - A Supplier account is refused even if listed (a bidder is never an authority administrator).
 *   - The use cases still require the actor's stored account to be Active, and they refuse self-assignment, so being listed does not
 *     make someone an approver. The list is read at start-up; changing it needs a restart (a deliberate, auditable operational step).
 * WHO the institution names is a legal/organisational decision this code does not make.
 */
export class ConfiguredAwardAuthorityPolicy implements AwardAuthorityPolicyInterface {
  readonly #allowed: ReadonlySet<string>;
  constructor(administratorUserIds: readonly string[]) {
    this.#allowed = new Set(administratorUserIds.filter((id) => typeof id === "string" && id.trim() !== ""));
  }
  async canAdministerAuthority(actor: { userId: string; roleName: string }): Promise<boolean> {
    if (this.#allowed.size === 0) return false;
    if (typeof actor?.userId !== "string" || actor.roleName === "Supplier") return false;
    return this.#allowed.has(actor.userId);
  }
}
