import type { Reevaluation } from "@/entities/Reevaluation";

/**
 * Repository for reevaluations (Stage 6F). Records are never deleted; only `complete` changes one (Open -> Completed).
 *  - create: throws DuplicateReevaluationException when the award already has a reevaluation, the (tender, round) exists, or the tender
 *    already has an Open one. Unique indexes decide, so concurrent requests produce exactly one record.
 *  - findByAwardId / findOpenByTenderId: null when none. findByTenderId: every reevaluation of the tender, oldest round first.
 *  - complete: conditional on the stored status being Open. Completing a reevaluation that is already Completed with the SAME replacement
 *    report is a harmless repeat (returns it); with a different report it throws ReevaluationRepositoryException. Unknown id: same exception.
 * A read failure THROWS: callers that make security or consistency decisions must treat a throw as "cannot be verified".
 */
export interface ReevaluationRepositoryInterface {
  create(reevaluation: Reevaluation): Promise<Reevaluation>;
  findByAwardId(awardId: string): Promise<Reevaluation | null>;
  findOpenByTenderId(tenderId: string): Promise<Reevaluation | null>;
  findByTenderId(tenderId: string): Promise<Reevaluation[]>;
  /** Every Open reevaluation (at most one per tender), oldest first, at most `limit` (default 200). Read-only (Stage 6G recovery). */
  findOpen(limit?: number): Promise<Reevaluation[]>;
  complete(reevaluation: Reevaluation): Promise<Reevaluation>;
}
