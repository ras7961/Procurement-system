import { AWARD_STATUSES, type AwardStatus } from "@/entities/Award";
import { InvalidAwardDataException } from "@/entities/exceptions";
import { normalizeAwardPaging, type AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import { createAwardAccess } from "./awardAccess";

const SCAN_CHUNK = 100;
const MAX_SCANNED = 5000;

/**
 * Lists the awards the caller may see, newest first. Visibility is decided per award (tender ownership or counted committee
 * assignment); the page is filled from visible awards only, so paging never leaks or skips records. At most MAX_SCANNED awards are scanned.
 */
export class ListAwardsUseCase {
  private readonly access;
  constructor(authorization: AuthorizeUseCase, tenders: TenderRepositoryInterface, assignments: CommitteeAssignmentRepositoryInterface, private readonly awards: AwardRepositoryInterface, authorities?: AwardApprovalAuthorityRepositoryInterface, decisions?: AwardDecisionRepositoryInterface) {
    this.access = createAwardAccess(authorization, tenders, assignments, authorities, decisions);
  }

  async execute(input: { actingUserId: string; tenderId?: string; selectedSupplierId?: string; status?: AwardStatus; limit?: number; skip?: number }) {
    const who = await this.access.reader(input?.actingUserId);
    if (input.status !== undefined && !(AWARD_STATUSES as readonly string[]).includes(input.status)) throw new InvalidAwardDataException([`status must be one of: ${AWARD_STATUSES.join(", ")}`]);
    const { limit, skip } = normalizeAwardPaging(input);
    const visible = [];
    let toSkip = skip;
    for (let offset = 0; offset < MAX_SCANNED && visible.length < limit; offset += SCAN_CHUNK) {
      const chunk = await this.awards.findAll({ tenderId: input.tenderId, selectedSupplierId: input.selectedSupplierId, status: input.status, limit: SCAN_CHUNK, skip: offset });
      for (const award of chunk) {
        if (visible.length >= limit) break;
        if (!(await this.access.mayRead(who, award))) continue;
        if (toSkip > 0) toSkip -= 1;
        else visible.push(award.toJSON());
      }
      if (chunk.length < SCAN_CHUNK) break;
    }
    return { awards: visible };
  }
}
