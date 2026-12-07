import { AwardDecision, type AwardDecisionProps } from "@/entities/AwardDecision";
import { AwardRepositoryException } from "@/entities/exceptions";
import { toDomainDate } from "./userDocumentMapper";

/** Stored form of an award decision: `_id` is the decision id. Append-only: documents are inserted once and never changed. */
export type AwardDecisionDocument = Omit<AwardDecisionProps, "decisionId"> & { _id: string };

export function toAwardDecisionDocument(d: AwardDecision): AwardDecisionDocument {
  const { decisionId, ...rest } = d.toProps();
  return { _id: decisionId, ...rest };
}

export function toAwardDecision(d: AwardDecisionDocument): AwardDecision {
  try {
    return AwardDecision.restore({
      decisionId: d._id, awardId: d.awardId, tenderId: d.tenderId, evaluationReportId: d.evaluationReportId, recommendedBidId: d.recommendedBidId,
      selectedSupplierId: d.selectedSupplierId, decision: d.decision, decidedBy: d.decidedBy, decidedAt: toDomainDate(d.decidedAt),
      justification: d.justification, awardVersionBefore: d.awardVersionBefore, awardVersionAfter: d.awardVersionAfter,
    });
  } catch (error) {
    throw new AwardRepositoryException({ cause: error, details: { reason: "stored award decision is invalid" } });
  }
}
