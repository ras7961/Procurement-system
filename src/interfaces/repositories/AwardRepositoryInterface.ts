import type { Award, AwardStatus } from "@/entities/Award";
import { DEFAULT_AWARD_PAGE_SIZE, MAX_AWARD_PAGE_SIZE } from "@/entities/Award";

/**
 * Repository for awards (Stage 6B).
 *  - create: at most ONE PendingApproval award per tender; a second throws DuplicateAwardException, atomically (unique partial index).
 *  - findByTenderId: the tender's most recently created award (today the only possible one), or null.
 *  - findAll: newest first; exact-match filters; limit 1..100 (default 20).
 * Awards are never deleted. Their status changes only through AwardDecisionRepositoryInterface.record() (Stage 6C), which updates it
 * version-conditionally together with the decision record.
 * Uniqueness: one PendingApproval award per tender, and one award per evaluation report (so a decided award is never re-prepared from the same report).
 */
export interface AwardFilters {
  tenderId?: string;
  selectedSupplierId?: string;
  status?: AwardStatus;
  limit?: number;
  skip?: number;
}
export function normalizeAwardPaging(input: { limit?: number; skip?: number } = {}) {
  return {
    limit: Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_AWARD_PAGE_SIZE), 1), MAX_AWARD_PAGE_SIZE),
    skip: Math.max(Math.trunc(input.skip ?? 0), 0),
  };
}
export interface AwardRepositoryInterface {
  create(award: Award): Promise<Award>;
  findById(awardId: string): Promise<Award | null>;
  findByTenderId(tenderId: string): Promise<Award | null>;
  findAll(filters?: AwardFilters): Promise<Award[]>;
}
