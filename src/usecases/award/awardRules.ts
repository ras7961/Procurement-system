import {
  AwardPreconditionException, InvalidAwardDataException, InvalidTenderStatusException, TenderNotFoundException,
} from "@/entities/exceptions";
import type { Tender } from "@/entities/Tender";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";

export type AwardRuleDependencies = {
  users: UserRepositoryInterface;
  tenders: TenderRepositoryInterface;
  reports: EvaluationReportRepositoryInterface;
  bids: BidRepositoryInterface;
  suppliers: SupplierRepositoryInterface;
};

/**
 * The Stage 6B rules that establish WHICH bid and supplier an award is for, shared by award preparation and the decision step so they
 * cannot drift apart. Nothing here comes from a caller except the tender id:
 *   1. the tender exists and is Closed;
 *   2. its submitted EvaluationReport exists (one per tender) and belongs to the tender;
 *   3. the report names a recommended bid (null means no bid qualified);
 *   4. the report's ranking snapshot is complete and that bid is its single rank-1, qualified, untied row;
 *   5. the live bid exists, belongs to the tender, is not Withdrawn, and has the same supplier as the snapshot row;
 *   6. the supplier profile exists, is not Rejected, and its user account is Active.
 * It performs no writes.
 */
export async function deriveAwardBasis(deps: AwardRuleDependencies, tenderId: unknown, action = "create an award") {
  if (typeof tenderId !== "string" || !/^\S{1,100}$/.test(tenderId)) throw new InvalidAwardDataException(["tenderId is required"]);
  const tender = await deps.tenders.findById(tenderId);
  if (tender === null) throw new TenderNotFoundException();
  if (tender.status !== "Closed") throw new InvalidTenderStatusException(tender.status, action);
  return verifyRecommendation(deps, tender);
}

/** Steps 2-6 for an already loaded tender. Used directly by the decision step, which checks the tender state itself. */
export async function verifyRecommendation(deps: AwardRuleDependencies, tender: Tender) {
  const report = await deps.reports.findByTenderId(tender.tenderId);
  if (report === null) throw new AwardPreconditionException("EVALUATION_REPORT_NOT_FOUND", "the tender has no submitted evaluation report");
  if (report.tenderId !== tender.tenderId) throw new AwardPreconditionException("REPORT_TENDER_MISMATCH", "the evaluation report belongs to another tender");
  const recommendedBidId = report.recommendedBidId;
  if (recommendedBidId === null) throw new AwardPreconditionException("NO_RECOMMENDED_BID", "the evaluation report recommends no bid");

  const ranking = report.ranking;
  const top = ranking.filter((row) => row.rank === 1);
  const row = top[0];
  if (ranking.length === 0 || ranking.some((r) => !r.fullyEvaluated)) throw new AwardPreconditionException("REPORT_INCOMPLETE", "the evaluation report is incomplete");
  if (top.length !== 1 || row === undefined || row.bidId !== recommendedBidId || row.qualified !== true || row.tied) {
    throw new AwardPreconditionException("RECOMMENDATION_NOT_TOP_RANKED", "the recommended bid is not the report's single qualified top-ranked bid");
  }

  const bid = await deps.bids.findById(recommendedBidId);
  if (bid === null) throw new AwardPreconditionException("BID_NOT_FOUND", "the recommended bid does not exist");
  if (bid.tenderId !== tender.tenderId) throw new AwardPreconditionException("BID_TENDER_MISMATCH", "the recommended bid belongs to another tender");
  if (!bid.isEligibleForEvaluation()) throw new AwardPreconditionException("BID_WITHDRAWN", "the recommended bid has been withdrawn");
  if (bid.supplierId !== row.supplierId) throw new AwardPreconditionException("SUPPLIER_MISMATCH", "the bid's supplier does not match the evaluation report");

  const supplier = await deps.suppliers.findById(bid.supplierId);
  if (supplier === null) throw new AwardPreconditionException("SUPPLIER_NOT_FOUND", "the supplier does not exist");
  const account = await deps.users.findById(supplier.userId);
  if (supplier.verificationStatus === "Rejected" || account === null || !account.isActive()) {
    throw new AwardPreconditionException("SUPPLIER_INELIGIBLE", "the supplier is not eligible");
  }
  return { tender, report, bid, supplier };
}
