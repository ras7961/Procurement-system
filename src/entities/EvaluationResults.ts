import type { Bid } from "./Bid";
import type { Evaluation } from "./Evaluation";
import type { EvaluationSetup } from "./EvaluationSetup";

/**
 * Pure computation of the evaluation results of a tender (no storage, no clock). Decision support for the human committee:
 * it ranks, it never awards.
 *
 * Assumptions to confirm (the documents do not define how several members' scores combine):
 *   - A bid's technical (and financial) score is the ARITHMETIC MEAN of the counted members' completed evaluations.
 *   - A bid is compliant only if EVERY counted member recorded Compliant.
 *   - A bid is "fully evaluated" when every counted member has a Completed evaluation of it.
 *   - Qualified = compliant AND (no minimum, or mean technical score >= minimumTechnicalScore).
 *   - LowestEvaluatedPrice: qualified bids ranked by price (the bid's financialProposal), lowest first.
 *   - WeightedTechnicalFinancial: qualified bids ranked by mean weighted total, highest first.
 *   - Equal keys are flagged `tied`; the order among them (earlier submission, then bidId) is NOT a decision.
 * Withdrawn bids (Bid.isEligibleForEvaluation() false) never appear.
 */
export interface RankedBid {
  bidId: string;
  supplierId: string;
  evaluatedPrice: number;
  fullyEvaluated: boolean;
  evaluationsCompleted: number;
  meanTechnicalScore: number | null;
  meanFinancialScore: number | null;
  meanTotalScore: number | null;
  compliant: boolean | null;
  qualified: boolean | null;
  rank: number | null;
  tied: boolean;
}

const mean = (values: number[]): number | null => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

export function computeEvaluationResults(input: { setup: EvaluationSetup; bids: Bid[]; evaluations: Evaluation[]; memberIds: readonly string[] }): RankedBid[] {
  const { setup, evaluations, memberIds } = input;
  const weighted = setup.method === "WeightedTechnicalFinancial";
  const rows = input.bids
    .filter((bid) => bid.isEligibleForEvaluation())
    .map((bid) => {
      const done = evaluations.filter((e) => e.bidId === bid.bidId && e.evaluationStatus === "Completed" && memberIds.includes(e.evaluatorId));
      const evaluatedBy = new Set(done.map((e) => e.evaluatorId));
      const fullyEvaluated = memberIds.length > 0 && memberIds.every((id) => evaluatedBy.has(id));
      const technical = mean(done.map((e) => e.technicalScore ?? 0));
      const compliant = fullyEvaluated ? done.every((e) => e.complianceResult === "Compliant") : null;
      const qualified = fullyEvaluated ? compliant === true && (setup.minimumTechnicalScore === null || (technical ?? 0) >= setup.minimumTechnicalScore) : null;
      const row: RankedBid = {
        bidId: bid.bidId,
        supplierId: bid.supplierId,
        evaluatedPrice: bid.financialProposal,
        fullyEvaluated,
        evaluationsCompleted: done.length,
        meanTechnicalScore: technical,
        meanFinancialScore: weighted ? mean(done.map((e) => e.financialScore ?? 0)) : null,
        meanTotalScore: weighted ? mean(done.map((e) => e.totalScore ?? 0)) : null,
        compliant,
        qualified,
        rank: null,
        tied: false,
      };
      return { row, submittedAt: bid.submissionDate.getTime() };
    });

  const key = (r: RankedBid) => (weighted ? -(r.meanTotalScore ?? 0) : r.evaluatedPrice);
  const ranked = rows
    .filter((x) => x.row.qualified === true)
    .sort((a, b) => key(a.row) - key(b.row) || a.submittedAt - b.submittedAt || a.row.bidId.localeCompare(b.row.bidId));
  ranked.forEach((x, i) => {
    x.row.rank = i + 1;
    const next = ranked[i + 1];
    const prev = ranked[i - 1];
    x.row.tied = (next !== undefined && key(next.row) === key(x.row)) || (prev !== undefined && key(prev.row) === key(x.row));
  });
  return rows
    .map((x) => x.row)
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.bidId.localeCompare(b.bidId));
}
