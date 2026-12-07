import type { SupplierAffiliation } from "@/entities/SupplierAffiliation";

/**
 * Repository for supplier affiliations (Stage 6E). Append-only: there is no update or delete.
 *  - create: one record per (supplier, user); a second throws DuplicateSupplierAffiliationException (unique index, atomic).
 *  - findByUserId: ALL affiliations of a user, paged (`limit` 1 to 500, default 100; `skip`), ordered by recordedAt then id so pages are stable.
 *    A read failure THROWS (callers that make security decisions must treat a throw as "cannot be verified" and refuse).
 *  - findBySupplierId: the affiliations of a supplier, paged the same way.
 */
export const MAX_AFFILIATION_PAGE_SIZE = 500;
export function normalizeAffiliationPaging(input: { limit?: number; skip?: number } = {}) {
  return { limit: Math.min(Math.max(Math.trunc(input.limit ?? 100), 1), MAX_AFFILIATION_PAGE_SIZE), skip: Math.max(Math.trunc(input.skip ?? 0), 0) };
}
export interface SupplierAffiliationRepositoryInterface {
  create(affiliation: SupplierAffiliation): Promise<SupplierAffiliation>;
  findByUserId(userId: string, paging?: { limit?: number; skip?: number }): Promise<SupplierAffiliation[]>;
  findBySupplierId(supplierId: string, paging?: { limit?: number; skip?: number }): Promise<SupplierAffiliation[]>;
}
