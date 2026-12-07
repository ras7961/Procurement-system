import { EvaluationSetup, MAX_SCORE, type ProcurementType } from "@/entities/EvaluationSetup";
import {
  EvaluationSetupLockedException,
  EvaluationSetupNotFoundException,
  InvalidEvaluationSetupException,
  TenderNotFoundException,
  UnauthorizedAccessException,
} from "@/entities/exceptions";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import { isApproverOf } from "@/usecases/award/awardAccess";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

/**
 * Evaluation methodology of a tender (approved Stage 3 decision 2). NOT an ODD use case. See EvaluationSetup for the methods.
 *
 *   set  `tender:update`: the Administrator, or the Procurement Broker who owns the tender (another broker's tender looks like
 *        "not found"). Allowed only while the tender is Draft or Published AND no bid exists yet: criteria and weights cannot change
 *        once bids are submitted. A bid submitted in the same instant is not coordinated by a transaction, so evaluation also checks
 *        that the methodology is older than every bid (see BidEvaluationUseCase).
 *   get  `evaluation:read`: Administrator, the owning Broker, or an Active member assigned to the tender. Suppliers are denied
 *        (no documented rule says what they may see of it).
 */
export interface SetMethodologyInput {
  actingUserId: string;
  tenderId: string;
  procurementType: ProcurementType;
  minimumTechnicalScore?: number | null;
  technicalWeight?: number | null;
  financialWeight?: number | null;
  /** Stage 10.3A: the tender's own weighted criteria (none: the original single technical-score model). The ids are generated here, never client-supplied. */
  criteria?: Array<{ name: string; description?: string; guidance?: string; maxScore?: number; weight: number }>;
}

export class EvaluationSetupUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly setups: EvaluationSetupRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly clock: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    /** Lets the tender's assigned award approver READ the methodology (and nothing else). */
    private readonly authorities?: AwardApprovalAuthorityRepositoryInterface,
  ) {}

  async setMethodology(input: SetMethodologyInput) {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "tender:update" });
    const { userId, roleName } = granted.user;
    if (roleName !== "Administrator" && roleName !== "Procurement Broker") throw new UnauthorizedAccessException();

    const tender = await this.tenders.findById(this.requireId(input.tenderId));
    if (tender === null || (roleName === "Procurement Broker" && tender.brokerId !== userId)) throw new TenderNotFoundException();
    if (tender.status !== "Draft" && tender.status !== "Published") throw new EvaluationSetupLockedException();
    if ((await this.bids.findByTenderId(tender.tenderId, { limit: 1 })).length > 0) throw new EvaluationSetupLockedException();

    const setup = EvaluationSetup.restore({
      tenderId: tender.tenderId,
      procurementType: input.procurementType,
      method: input.procurementType === "Consultancy" ? "WeightedTechnicalFinancial" : "LowestEvaluatedPrice",
      minimumTechnicalScore: input.minimumTechnicalScore ?? null,
      technicalWeight: input.technicalWeight ?? null,
      financialWeight: input.financialWeight ?? null,
      criteria: (input.criteria ?? []).map((c) => ({ criterionId: this.newId(), name: c.name, description: c.description ?? "", guidance: c.guidance ?? "", maxScore: c.maxScore ?? MAX_SCORE, weight: c.weight })),
      updatedBy: userId,
      updatedAt: this.clock(),
    });
    return (await this.setups.save(setup)).toJSON();
  }

  async getMethodology(input: { actingUserId: string; tenderId: string }) {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "evaluation:read" });
    const { userId, roleName } = granted.user;
    const tender = await this.tenders.findById(this.requireId(input.tenderId));
    if (roleName === "Administrator") {
      if (tender === null) throw new TenderNotFoundException();
    } else if (roleName === "Procurement Broker") {
      if (tender === null || (tender.brokerId !== userId && !(await isApproverOf(this.authorities, tender.tenderId, userId)))) throw new TenderNotFoundException();
    } else if (roleName === "Evaluation Committee") {
      const assignment = tender ? await this.assignments.findByTenderAndEvaluator(tender.tenderId, userId) : null;
      if (tender === null || assignment === null || assignment.status !== "Active") throw new UnauthorizedAccessException();
    } else {
      throw new UnauthorizedAccessException();
    }
    const setup = await this.setups.findByTenderId(tender.tenderId);
    if (setup === null) throw new EvaluationSetupNotFoundException();
    return setup.toJSON();
  }

  private requireId(value: unknown): string {
    if (typeof value !== "string" || !/^\S{1,100}$/.test(value)) throw new InvalidEvaluationSetupException(["tenderId is required (1 to 100 characters, no spaces)"]);
    return value;
  }
}
