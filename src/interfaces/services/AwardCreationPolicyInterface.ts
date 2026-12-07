/**
 * POLICY PORT (Stage 6B): who may create a (pending) award for a tender.
 *
 * The approved requirements name no such actor and the permission matrix has no permission for it. Creating an award is not
 * `user:manage`, is not granted to Administrators, Brokers or Committee members merely because of their role, and is never done by AI.
 * The composition root wires the CLOSED policy (always refuses) until the project owner decides. Tests wire a permissive fake.
 */
export interface AwardCreationPolicyInterface {
  /** True only if this ACTIVE user may create an award for this tender. Must fail closed (false) when unsure. */
  canCreateAward(actor: { userId: string; roleName: string }, tenderId: string): Promise<boolean>;
}
