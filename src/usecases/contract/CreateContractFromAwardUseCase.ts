import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { Contract } from "@/entities/Contract";
import {
  AwardNotApprovedException, AwardNotFoundException, ContractOriginInvalidException, DuplicateContractException, TenderNotAwardedException,
} from "@/entities/exceptions";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { ContractRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { createContractAccess } from "./contractAccess";
import type { ContractTermsInput } from "./ContractAdministrationUseCase";

/**
 * Stage 6D. The ONLY way to create a contract: from an Approved award. The input is the award id plus the contract TERMS; the tender,
 * report, winning bid and supplier are read from stored records, never from the request.
 *
 * ORDER (each step refuses and writes nothing):
 *   1. the caller holds `contract:manage` (existing permission; Administrator or Broker); no new permission or role;
 *   2. the award exists, and its tender is in the caller's scope (a Broker only their own tender, an Administrator all). Anything
 *      out of scope looks exactly like "award not found";
 *   3. SAFE RETRY: if a contract already exists for this award (or tender) and it was created by this same caller with identical terms,
 *      that contract is returned (`created: false`) and nothing is written. Any other existing contract is a DuplicateContract;
 *   4. the award is Approved (Pending, Rejected and ReturnedForReevaluation never produce a contract);
 *   5. exactly one immutable decision exists for the award, it is Approved, and it matches the award (award, tender, report, bid,
 *      supplier, and the award version after the decision);
 *   6. the tender exists and is Awarded (an Awarded tender alone is not enough: steps 4-5 must hold too);
 *   7. the tender's evaluation report is the award's report and recommends the award's bid;
 *   8. the winning bid exists, belongs to the tender and to the selected supplier, and is not withdrawn;
 *   9. the supplier exists, is not Rejected and has an Active account (the same eligibility as award preparation; Stage 5 itself
 *      only required an eligible bid);
 *  10. the contract is created Draft with the award origin. The unique `tenderId` and `awardId` indexes settle concurrent requests:
 *      the loser gets DuplicateContract (or, when it is a retry by the same caller with the same terms, the winner's contract).
 * AI is not involved, and nothing here changes the award, the decision or the tender.
 */
export class CreateContractFromAwardUseCase {
  private readonly access;
  constructor(
    authorization: AuthorizeUseCase,
    private readonly contracts: ContractRepositoryInterface,
    private readonly awards: AwardRepositoryInterface,
    private readonly decisions: AwardDecisionRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly users: UserRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    /** Stage 7: told AFTER the contract was stored. Never throws, never changes the result. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {
    this.access = createContractAccess(authorization, contracts, suppliers);
  }

  async execute(input: { actingUserId: string; awardId: string } & ContractTermsInput): Promise<{ contract: ReturnType<Contract["toJSON"]>; created: boolean }> {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    if (typeof input.awardId !== "string" || !/^\S{1,100}$/.test(input.awardId)) throw new AwardNotFoundException();
    const award = await this.awards.findById(input.awardId);
    if (award === null) throw new AwardNotFoundException();
    const tender = await this.tenders.findById(award.tenderId);
    if (tender !== null && who.roleName !== "Administrator" && tender.brokerId !== who.userId) throw new AwardNotFoundException();

    const existing = (await this.contracts.findByAwardId(award.awardId)) ?? (await this.contracts.findByTenderId(award.tenderId));
    if (existing !== null) {
      if (existing.awardId === award.awardId && sameTerms(existing, input) && existing.toProps().createdBy === who.userId) {
        if (existing.status === "Draft") await this.#announce(existing.contractId, existing.tenderId, who.userId); // idempotent: heals an announcement lost to a crash
        return { contract: existing.toJSON(), created: false };
      }
      throw new DuplicateContractException();
    }

    if (award.status !== "Approved") throw new AwardNotApprovedException(award.status);
    const recorded = await this.decisions.findByAwardId(award.awardId);
    const decision = recorded[0];
    if (recorded.length !== 1 || decision === undefined) throw new ContractOriginInvalidException("DECISION_MISSING");
    if (decision.decision !== "Approved") throw new ContractOriginInvalidException("DECISION_NOT_APPROVED");
    if (decision.awardId !== award.awardId || decision.tenderId !== award.tenderId || decision.evaluationReportId !== award.evaluationReportId
      || decision.recommendedBidId !== award.recommendedBidId || decision.selectedSupplierId !== award.selectedSupplierId || decision.awardVersionAfter !== award.version) {
      throw new ContractOriginInvalidException("DECISION_INCONSISTENT");
    }
    if (tender === null) throw new ContractOriginInvalidException("TENDER_MISSING");
    if (tender.status !== "Awarded") throw new TenderNotAwardedException();

    const report = await this.reports.findByTenderId(tender.tenderId);
    if (report === null || report.tenderId !== tender.tenderId || report.reportId !== award.evaluationReportId || report.recommendedBidId !== award.recommendedBidId) {
      throw new ContractOriginInvalidException("REPORT_MISMATCH");
    }
    const bid = await this.bids.findById(award.recommendedBidId);
    if (bid === null) throw new ContractOriginInvalidException("BID_NOT_FOUND");
    if (bid.tenderId !== tender.tenderId) throw new ContractOriginInvalidException("BID_TENDER_MISMATCH");
    if (bid.supplierId !== award.selectedSupplierId) throw new ContractOriginInvalidException("BID_SUPPLIER_MISMATCH");
    if (!bid.isEligibleForEvaluation()) throw new ContractOriginInvalidException("BID_WITHDRAWN");
    const supplier = await this.suppliers.findById(award.selectedSupplierId);
    if (supplier === null) throw new ContractOriginInvalidException("SUPPLIER_NOT_FOUND");
    const account = await this.users.findById(supplier.userId);
    if (supplier.verificationStatus === "Rejected" || account === null || !account.isActive()) throw new ContractOriginInvalidException("SUPPLIER_INELIGIBLE");

    const contract = Contract.create({
        contractId: this.newId(), awardId: award.awardId, evaluationReportId: award.evaluationReportId, bidId: bid.bidId, tenderId: tender.tenderId,
        supplierId: supplier.supplierId, brokerId: tender.brokerId, createdBy: who.userId, now: this.now(),
        contractTitle: input.contractTitle, contractDescription: input.contractDescription, contractAmount: input.contractAmount,
        startDate: input.startDate, endDate: input.endDate, termsAndConditions: input.termsAndConditions,
    });
    try {
      const stored = await this.contracts.create(contract);
      await this.#announce(stored.contractId, stored.tenderId, who.userId);
      return { contract: stored.toJSON(), created: true };
    } catch (error) {
      if (error instanceof DuplicateContractException) {
        // A concurrent request won. If it is the same caller retrying the same request, hand back that contract.
        const winner = await this.contracts.findByAwardId(award.awardId);
        if (winner !== null && sameTerms(winner, input) && winner.toProps().createdBy === who.userId) return { contract: winner.toJSON(), created: false };
      }
      throw error;
    }
  }

  #announce(contractId: string, tenderId: string, actorUserId: string) {
    return this.events.record({ type: "contract.created", entityType: "contract", entityId: contractId, references: { contractId, tenderId }, actorUserId, occurredAt: this.now() });
  }
}

function sameTerms(c: Contract, t: ContractTermsInput): boolean {
  const p = c.toProps();
  return p.contractTitle === String(t.contractTitle).trim() && p.contractDescription === String(t.contractDescription).trim() && p.contractAmount === t.contractAmount
    && p.startDate.getTime() === t.startDate.getTime() && p.endDate.getTime() === t.endDate.getTime() && p.termsAndConditions === String(t.termsAndConditions).trim();
}
