import { Award } from "@/entities/Award";
import {
  DuplicateAwardException, UnauthorizedAccessException,
} from "@/entities/exceptions";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { AwardCreationPolicyInterface } from "@/interfaces/services/AwardCreationPolicyInterface";
import { deriveAwardBasis } from "./awardRules";
import { generateId } from "@/shared/utilities/uuid";

/**
 * Creates a PendingApproval award for a Closed tender from its submitted evaluation report. It approves nothing, does not touch the
 * tender, and creates no contract.
 *
 * INPUT is only the actor and the tender id. The report, the bid and the supplier are NEVER taken from the caller: they are derived
 * from stored records, so a caller cannot nominate a winner.
 *
 * AUTHORIZATION: who may create an award is an undecided policy (AwardCreationPolicyInterface, closed until decided). The actor must
 * exist, be Active and have a role record before the policy is asked; every failure is the same 403, so nothing is revealed.
 *
 * HOW THE WINNING BID IS ESTABLISHED (Stage 3 rules, no new ranking logic here):
 *   1. the tender exists and is Closed;
 *   2. its submitted EvaluationReport exists (one per tender) and belongs to the tender;
 *   3. the report names a recommended bid (null means no bid qualified: nothing to award);
 *   4. the report's ranking snapshot is complete (every bid fully evaluated) and that bid is its single rank-1, qualified, untied row,
 *      which is exactly what BidEvaluationUseCase.submitReport accepted;
 *   5. the live bid exists, belongs to the tender, is not Withdrawn, and has the same supplier as the snapshot row;
 *   6. the supplier profile exists, is not Rejected, and its user account is Active (the existing bidding eligibility is an Active
 *      account with a profile; Rejected is excluded as a conservative rule);
 *   7. the tender has no pending award (also enforced atomically by the repository's unique partial index).
 */
export class CreateAwardUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly awards: AwardRepositoryInterface,
    private readonly policy: AwardCreationPolicyInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
  ) {}

  async execute(input: { actingUserId: string; tenderId: string }) {
    const actor = await this.requireActor(input?.actingUserId, input?.tenderId);
    const { tender, report, bid, supplier } = await deriveAwardBasis(
      { users: this.users, tenders: this.tenders, reports: this.reports, bids: this.bids, suppliers: this.suppliers }, input.tenderId);

    if ((await this.awards.findByTenderId(tender.tenderId)) !== null) throw new DuplicateAwardException();
    const award = Award.create({
      awardId: this.newId(), tenderId: tender.tenderId, evaluationReportId: report.reportId, recommendedBidId: bid.bidId,
      selectedSupplierId: supplier.supplierId, createdBy: actor, now: this.now(),
    });
    return (await this.awards.create(award)).toJSON(); // the unique pending-per-tender index settles any race
  }

  private async requireActor(actingUserId: unknown, tenderId: unknown): Promise<string> {
    if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
    const user = await this.users.findById(actingUserId);
    if (user === null || !user.isActive()) throw new UnauthorizedAccessException();
    const role = await this.roles.findById(user.roleId);
    if (role === null) throw new UnauthorizedAccessException();
    const tender = typeof tenderId === "string" ? tenderId : "";
    if ((await this.policy.canCreateAward({ userId: user.userId, roleName: role.roleName }, tender)) !== true) throw new UnauthorizedAccessException();
    return user.userId;
  }
}
