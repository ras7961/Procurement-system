import type { AwardApprovalAuthority, AwardAuthorityStatus } from "@/entities/AwardApprovalAuthority";

/**
 * ODD-style repository for Award Approval Authority (Stage 6A).
 *  - create: one ACTIVE authority per (user, tender); a second throws DuplicateAwardAuthorityException (unique index, atomic).
 *  - findActiveByUserAndTender: the user's authority for the tender whose status is Active (it may be past its expiry: callers decide).
 *  - findAll: newest first; filters are exact matches.
 *  - revoke: stores the already-revoked entity ONLY if the stored version still equals `expectedVersion` (else AwardAuthorityModifiedException);
 *    missing → AwardAuthorityNotFoundException. Records are never deleted.
 */
export interface AwardAuthorityFilters {
  userId?: string;
  tenderId?: string;
  status?: AwardAuthorityStatus;
  limit?: number;
  skip?: number;
}
export const DEFAULT_AUTHORITY_PAGE_SIZE = 20;
export const MAX_AUTHORITY_PAGE_SIZE = 100;
export function normalizeAuthorityPaging(input: { limit?: number; skip?: number } = {}) {
  return {
    limit: Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_AUTHORITY_PAGE_SIZE), 1), MAX_AUTHORITY_PAGE_SIZE),
    skip: Math.max(Math.trunc(input.skip ?? 0), 0),
  };
}
export interface AwardApprovalAuthorityRepositoryInterface {
  create(authority: AwardApprovalAuthority): Promise<AwardApprovalAuthority>;
  findById(authorityId: string): Promise<AwardApprovalAuthority | null>;
  findActiveByUserAndTender(userId: string, tenderId: string): Promise<AwardApprovalAuthority | null>;
  findAll(filters?: AwardAuthorityFilters): Promise<AwardApprovalAuthority[]>;
  revoke(authority: AwardApprovalAuthority, condition: { expectedVersion: number }): Promise<AwardApprovalAuthority>;
}
