/**
 * POLICY PORT (Stage 6A): who may ASSIGN or REVOKE award approval authority.
 *
 * The approved requirements do not say who that is, and the permission matrix has no permission for it. Rather than invent a
 * permission or assume every Administrator may do it, the decision is a port. The composition root wires the CLOSED policy
 * (always refuses) until the project owner decides; tests wire a permissive fake.
 */
export interface AwardAuthorityPolicyInterface {
  /** True only if this ACTIVE user may assign and revoke award approval authority. Must fail closed (false) when unsure. */
  canAdministerAuthority(actor: { userId: string; roleName: string }): Promise<boolean>;
}
