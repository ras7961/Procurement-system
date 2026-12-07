import type { Tender } from "@/entities/Tender";

/**
 * PORT (Stage 7): who could decide an award of this tender right now. Used ONLY to decide who is TOLD that an award awaits a decision;
 * it records and approves nothing. Implemented in `usecases/award` on top of the existing Stage 6A authority validation and the Stage 6E
 * conflict-of-interest validator, so the notification module never re-implements those rules.
 */
export interface AwardApproverDirectoryInterface {
  /** User ids holding VALID approval authority for the tender and free of conflicts. Excludes anyone ineligible; storage errors propagate. */
  findEligibleApproverIds(tender: Tender): Promise<string[]>;
}
