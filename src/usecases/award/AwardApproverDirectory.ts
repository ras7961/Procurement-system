import { AwardAuthorityDeniedException, AwardDecisionNotPermittedException, AwardInconsistentException } from "@/entities/exceptions";
import type { Tender } from "@/entities/Tender";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { AwardApproverDirectoryInterface } from "@/interfaces/services/AwardApproverDirectoryInterface";
import type { AwardConflictValidator } from "./AwardConflictValidator";
import type { ValidateAwardApprovalAuthorityUseCase } from "./ValidateAwardApprovalAuthorityUseCase";

/**
 * Stage 7: lists the officials who currently hold valid, conflict-free approval authority for a tender, by running the SAME checks a decision
 * runs (authority validation, then the conflict validator). Read-only: it grants, records and decides nothing. An official who fails either
 * check (or whose conflict status cannot be established) is left out; a storage failure is NOT treated as "ineligible", it propagates.
 */
export class AwardApproverDirectory implements AwardApproverDirectoryInterface {
  constructor(
    private readonly authorities: AwardApprovalAuthorityRepositoryInterface,
    private readonly validateAuthority: ValidateAwardApprovalAuthorityUseCase,
    private readonly conflicts: AwardConflictValidator,
  ) {}

  async findEligibleApproverIds(tender: Tender): Promise<string[]> {
    const ids: string[] = [];
    for (const grant of await this.authorities.findAll({ tenderId: tender.tenderId, status: "Active", limit: 100 })) {
      try {
        await this.validateAuthority.execute({ userId: grant.userId, tenderId: tender.tenderId });
        await this.conflicts.assertNoConflict(grant.userId, tender);
        if (!ids.includes(grant.userId)) ids.push(grant.userId);
      } catch (error) {
        const ineligible = error instanceof AwardAuthorityDeniedException || error instanceof AwardDecisionNotPermittedException || error instanceof AwardInconsistentException;
        if (!ineligible) throw error;
      }
    }
    return ids;
  }
}
