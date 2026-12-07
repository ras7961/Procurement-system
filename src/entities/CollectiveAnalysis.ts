import type { Evaluation } from "./Evaluation";
import { MAX_SCORE, type EvaluationCriterion } from "./EvaluationSetup";

/**
 * Stage 10.3A. Pure analysis for the COLLECTIVE stage of one bid: how the members' scores compare, criterion by criterion, and where they
 * disagree. Nothing here decides anything: it shows the committee where to talk.
 *
 * DISCREPANCY RULE (a system default, NOT a rule from the Directive or the SRS; to confirm): a criterion is FLAGGED when the highest and the
 * lowest member score differ by more than DISCREPANCY_FRACTION of that criterion's maximum score. For a tender without criteria the
 * technical score (0 to MAX_SCORE) is compared the same way. Flagging never changes a score: originals are always preserved.
 */
export const DISCREPANCY_FRACTION = 0.3;

export interface MemberCriterionScore {
  evaluatorId: string;
  score: number;
  comment: string;
  evidenceReference: string;
}
export interface CriterionAggregate {
  /** null for the single technical score of a tender without criteria. */
  criterionId: string | null;
  name: string;
  weight: number | null;
  maxScore: number;
  scores: MemberCriterionScore[];
  mean: number | null;
  min: number | null;
  max: number | null;
  spread: number | null;
  discrepancy: boolean;
}

/** `evaluations` are the COMPLETED evaluations of ONE bid by the counted members. */
export function analyseBidCriteria(criteria: readonly EvaluationCriterion[], evaluations: readonly Evaluation[]): CriterionAggregate[] {
  const rows: Array<{ criterionId: string | null; name: string; weight: number | null; maxScore: number; scores: MemberCriterionScore[] }> =
    criteria.length === 0
      ? [{ criterionId: null, name: "Technical score", weight: null, maxScore: MAX_SCORE, scores: evaluations.flatMap((e) => (e.technicalScore === null ? [] : [{ evaluatorId: e.evaluatorId, score: e.technicalScore, comment: e.comments, evidenceReference: "" }])) }]
      : criteria.map((c) => ({
          criterionId: c.criterionId,
          name: c.name,
          weight: c.weight,
          maxScore: c.maxScore,
          scores: evaluations.flatMap((e) => {
            const given = e.criterionScores.find((s) => s.criterionId === c.criterionId);
            return given === undefined ? [] : [{ evaluatorId: e.evaluatorId, score: given.score, comment: given.comment, evidenceReference: given.evidenceReference }];
          }),
        }));
  return rows.map((row) => {
    const values = row.scores.map((s) => s.score);
    const min = values.length === 0 ? null : Math.min(...values);
    const max = values.length === 0 ? null : Math.max(...values);
    const spread = min === null || max === null ? null : max - min;
    return {
      ...row,
      mean: values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length,
      min,
      max,
      spread,
      discrepancy: spread !== null && values.length > 1 && spread > DISCREPANCY_FRACTION * row.maxScore,
    };
  });
}
