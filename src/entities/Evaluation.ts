import type { Bid, ComplianceStatus } from "./Bid";
import { EVALUATION_METHODS, MAX_SCORE, technicalScoreFromCriteria, type EvaluationCriterion, type EvaluationMethod } from "./EvaluationSetup";
import { COMPLIANCE_STATUSES } from "./Bid";
import {
  BidNotEligibleForEvaluationException,
  EvaluationAlreadyCompletedException,
  IncompleteEvaluationException,
  InvalidEvaluationScoreException,
} from "./exceptions";

/**
 * ODD: entities.Evaluation (SRS: Bid Evaluation, UC-06).
 *
 * Implemented (ODD): createEvaluation, assessTechnicalProposal, assessFinancialProposal, calculateTotalScore, checkCompliance,
 * addComments, completeEvaluation, getEvaluationDetails (toJSON).
 *
 * Approved Stage 3 decisions applied here:
 *   - `methodology` (not an ODD attribute) is copied from the tender's EvaluationSetup at creation. LowestEvaluatedPrice (Goods, Works):
 *     no financial score; the bid's price decides after technical qualification. WeightedTechnicalFinancial (Consultancy): both scores
 *     are required and `totalScore` = technical x technicalWeight/100 + financial x financialWeight/100 (weights come from the tender's setup).
 *   - Scores use a 0 to 100 scale (assumption to confirm).
 *   - `recordFinalResult` and the "Approved" status are NOT implemented: final approval belongs to a separate endorsing body whose role
 *     and permission do not exist yet. `finalResult` therefore stays null.
 *
 * Statuses move Pending -> In Progress -> Completed (final). complianceResult uses Compliant / NonCompliant. `tenderId` is copied from
 * the bid at creation and is never client-supplied.
 *
 * A withdrawn bid is never evaluated: createEvaluation uses the existing Bid.isEligibleForEvaluation() rule.
 */
export const EVALUATION_STATUSES = ["Pending", "In Progress", "Completed", "Approved"] as const;
export type EvaluationStatus = (typeof EVALUATION_STATUSES)[number];
export const EVALUATION_FINAL_RESULTS = ["Qualified", "Disqualified", "Recommended"] as const;
export type EvaluationFinalResult = (typeof EVALUATION_FINAL_RESULTS)[number];

export const EVALUATION_COMMENTS_MAX_LENGTH = 2000;
export const CRITERION_COMMENT_MAX_LENGTH = 1000;
export const EVIDENCE_REFERENCE_MAX_LENGTH = 300;

/**
 * Stage 10.3A: one evaluator's score for ONE criterion of the tender's methodology, with a justification and an optional evidence reference
 * (free text naming the supporting document and place, for example "Technical proposal, section 3.2"; it is the evaluator's own statement and
 * is not checked against a stored document).
 */
export interface CriterionScore {
  criterionId: string;
  score: number;
  comment: string;
  evidenceReference: string;
}
export const MAX_EVALUATION_PAGE_SIZE = 500;

export interface EvaluationProps {
  evaluationId: string;
  bidId: string;
  tenderId: string;
  evaluatorId: string;
  methodology: EvaluationMethod;
  technicalScore: number | null;
  financialScore: number | null;
  totalScore: number | null;
  comments: string;
  complianceResult: ComplianceStatus | null;
  evaluationDate: Date;
  evaluationStatus: EvaluationStatus;
  finalResult: EvaluationFinalResult | null;
  /** Stage 10.3A: per-criterion scores. Empty for a tender without criteria (the original single technical-score model) and for every record stored before. */
  criterionScores: CriterionScore[];
  /**
   * Stage 6F: the evaluation ROUND this record belongs to (1 = the original evaluation; a reevaluation opens round 2, 3...). It is set at
   * creation from the tender's active round and never changes. Records stored before Stage 6F have no round and are round 1. An evaluation
   * of an earlier round is never edited again; a reevaluation creates NEW evaluation records, so historical scores stay as they were.
   */
  round: number;
}
/** What callers may pass: `round` defaults to 1 (the original evaluation). */
export type EvaluationInput = Omit<EvaluationProps, "round" | "criterionScores"> & { round?: number; criterionScores?: CriterionScore[] };

const isScore = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_SCORE;
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);

export class Evaluation {
  #props: EvaluationProps;

  private constructor(props: EvaluationProps) {
    this.#props = props;
  }

  /** ODD createEvaluation(): a Pending evaluation for an eligible bid. The tender comes from the stored bid, the evaluator from the session. */
  static create(input: { evaluationId: string; bid: Bid; evaluatorId: string; methodology: EvaluationMethod; now: Date; round?: number }): Evaluation {
    if (!input.bid.isEligibleForEvaluation()) throw new BidNotEligibleForEvaluationException();
    return Evaluation.restore({
      evaluationId: input.evaluationId,
      bidId: input.bid.bidId,
      tenderId: input.bid.tenderId,
      evaluatorId: input.evaluatorId,
      methodology: input.methodology,
      technicalScore: null,
      financialScore: null,
      totalScore: null,
      comments: "",
      complianceResult: null,
      evaluationDate: input.now,
      evaluationStatus: "Pending",
      finalResult: null,
      criterionScores: [],
      round: input.round ?? 1,
    });
  }

  /** Rebuilds a stored evaluation, validating every field. */
  static restore(input: EvaluationInput): Evaluation {
    const props: EvaluationProps = { ...input, round: input.round ?? 1, criterionScores: input.criterionScores ?? [] };
    const issues: string[] = [];
    for (const key of ["evaluationId", "bidId", "tenderId", "evaluatorId"] as const) {
      if (typeof props[key] !== "string" || props[key].trim() === "") issues.push(`${key} is required`);
    }
    if (!isOneOf(EVALUATION_METHODS, props.methodology)) issues.push("methodology is invalid");
    for (const key of ["technicalScore", "financialScore", "totalScore"] as const) {
      if (props[key] !== null && !isScore(props[key])) issues.push(`${key} must be a number from 0 to ${MAX_SCORE}`);
    }
    if (typeof props.comments !== "string" || props.comments.length > EVALUATION_COMMENTS_MAX_LENGTH) issues.push(`comments must be at most ${EVALUATION_COMMENTS_MAX_LENGTH} characters`);
    if (props.complianceResult !== null && !isOneOf(COMPLIANCE_STATUSES, props.complianceResult)) issues.push("complianceResult is invalid");
    if (!(props.evaluationDate instanceof Date) || Number.isNaN(props.evaluationDate.getTime())) issues.push("evaluationDate is invalid");
    if (!isOneOf(EVALUATION_STATUSES, props.evaluationStatus)) issues.push("evaluationStatus is invalid");
    if (props.finalResult !== null && !isOneOf(EVALUATION_FINAL_RESULTS, props.finalResult)) issues.push("finalResult is invalid");
    if (!Number.isInteger(props.round) || props.round < 1) issues.push("round must be a positive whole number");
    if (!Array.isArray(props.criterionScores)) issues.push("criterionScores must be a list");
    else {
      const seen = new Set<string>();
      props.criterionScores.forEach((c, i) => {
        if (typeof c?.criterionId !== "string" || c.criterionId.trim() === "") issues.push(`criterionScores[${i}].criterionId is required`);
        else if (seen.has(c.criterionId)) issues.push(`criterionScores[${i}].criterionId is duplicated`);
        else seen.add(c.criterionId);
        if (typeof c?.score !== "number" || !Number.isFinite(c.score) || c.score < 0 || c.score > MAX_SCORE) issues.push(`criterionScores[${i}].score must be a number from 0 to ${MAX_SCORE}`);
        if (typeof c?.comment !== "string" || c.comment.length > CRITERION_COMMENT_MAX_LENGTH) issues.push(`criterionScores[${i}].comment must be at most ${CRITERION_COMMENT_MAX_LENGTH} characters`);
        if (typeof c?.evidenceReference !== "string" || c.evidenceReference.length > EVIDENCE_REFERENCE_MAX_LENGTH) issues.push(`criterionScores[${i}].evidenceReference must be at most ${EVIDENCE_REFERENCE_MAX_LENGTH} characters`);
      });
    }
    if (issues.length > 0) throw new InvalidEvaluationScoreException(issues);
    return new Evaluation({ ...props, criterionScores: props.criterionScores.map((c) => ({ ...c })), evaluationDate: new Date(props.evaluationDate.getTime()) });
  }

  get evaluationId() { return this.#props.evaluationId; }
  get bidId() { return this.#props.bidId; }
  get tenderId() { return this.#props.tenderId; }
  get evaluatorId() { return this.#props.evaluatorId; }
  get methodology() { return this.#props.methodology; }
  get technicalScore() { return this.#props.technicalScore; }
  get financialScore() { return this.#props.financialScore; }
  get totalScore() { return this.#props.totalScore; }
  get comments() { return this.#props.comments; }
  get complianceResult() { return this.#props.complianceResult; }
  get evaluationDate() { return new Date(this.#props.evaluationDate.getTime()); }
  get evaluationStatus() { return this.#props.evaluationStatus; }
  get finalResult() { return this.#props.finalResult; }
  get round() { return this.#props.round; }
  get criterionScores(): CriterionScore[] { return this.#props.criterionScores.map((c) => ({ ...c })); }

  /** ODD assessTechnicalProposal(). */
  assessTechnicalProposal(score: number): void {
    this.#assertOpen();
    if (!isScore(score)) throw new InvalidEvaluationScoreException(["technicalScore must be a number from 0 to ${MAX_SCORE}"]);
    this.#props = { ...this.#props, technicalScore: score, evaluationStatus: "In Progress" };
  }

  /**
   * Stage 10.3A: records the evaluator's score for one criterion of the tender's methodology. The score must be within 0 and the criterion's
   * maximum. Once EVERY criterion is scored, the technical score is computed from them (weights from the methodology); until then it stays
   * as it was. Scoring a criterion again replaces the earlier value while the evaluation is still open.
   */
  scoreCriterion(criteria: readonly EvaluationCriterion[], input: { criterionId: string; score: number; comment?: string; evidenceReference?: string }): void {
    this.#assertOpen();
    const criterion = criteria.find((c) => c.criterionId === input?.criterionId);
    if (criterion === undefined) throw new InvalidEvaluationScoreException(["the criterion does not belong to this tender's methodology"]);
    if (typeof input.score !== "number" || !Number.isFinite(input.score) || input.score < 0 || input.score > criterion.maxScore) {
      throw new InvalidEvaluationScoreException([`the score for "${criterion.name}" must be a number from 0 to ${criterion.maxScore}`]);
    }
    const comment = input.comment ?? this.#props.criterionScores.find((c) => c.criterionId === input.criterionId)?.comment ?? "";
    const evidenceReference = input.evidenceReference ?? this.#props.criterionScores.find((c) => c.criterionId === input.criterionId)?.evidenceReference ?? "";
    if (typeof comment !== "string" || comment.length > CRITERION_COMMENT_MAX_LENGTH) throw new InvalidEvaluationScoreException([`the comment must be at most ${CRITERION_COMMENT_MAX_LENGTH} characters`]);
    if (typeof evidenceReference !== "string" || evidenceReference.length > EVIDENCE_REFERENCE_MAX_LENGTH) throw new InvalidEvaluationScoreException([`the evidence reference must be at most ${EVIDENCE_REFERENCE_MAX_LENGTH} characters`]);
    const others = this.#props.criterionScores.filter((c) => c.criterionId !== input.criterionId);
    const criterionScores = [...others, { criterionId: input.criterionId, score: input.score, comment, evidenceReference }];
    const technical = technicalScoreFromCriteria(criteria, criterionScores);
    this.#props = { ...this.#props, criterionScores, technicalScore: technical ?? this.#props.technicalScore, evaluationStatus: "In Progress" };
  }

  /** ODD assessFinancialProposal(). */
  assessFinancialProposal(score: number): void {
    this.#assertOpen();
    if (!isScore(score)) throw new InvalidEvaluationScoreException(["financialScore must be a number from 0 to ${MAX_SCORE}"]);
    this.#props = { ...this.#props, financialScore: score, evaluationStatus: "In Progress" };
  }

  /** ODD checkCompliance(): records the evaluator's compliance result (a human decision; nothing is computed). */
  checkCompliance(result: ComplianceStatus): void {
    this.#assertOpen();
    if (!isOneOf(COMPLIANCE_STATUSES, result)) throw new InvalidEvaluationScoreException([`complianceResult must be one of: ${COMPLIANCE_STATUSES.join(", ")}`]);
    this.#props = { ...this.#props, complianceResult: result, evaluationStatus: "In Progress" };
  }

  /** ODD addComments(). */
  addComments(comments: string): void {
    this.#assertOpen();
    if (typeof comments !== "string" || comments.length > EVALUATION_COMMENTS_MAX_LENGTH) {
      throw new InvalidEvaluationScoreException([`comments must be at most ${EVALUATION_COMMENTS_MAX_LENGTH} characters`]);
    }
    this.#props = { ...this.#props, comments, evaluationStatus: "In Progress" };
  }

  /** ODD calculateTotalScore(): weighted methodology only; the weights come from the tender's setup. */
  calculateTotalScore(technicalWeight: number, financialWeight: number): void {
    this.#assertOpen();
    if (this.#props.methodology !== "WeightedTechnicalFinancial") throw new InvalidEvaluationScoreException(["a total score applies only to the weighted methodology"]);
    if (this.#props.technicalScore === null || this.#props.financialScore === null) throw new IncompleteEvaluationException(["technicalScore", "financialScore"].filter((k) => this.#props[k as "technicalScore" | "financialScore"] === null));
    const total = (this.#props.technicalScore * technicalWeight + this.#props.financialScore * financialWeight) / 100;
    this.#props = { ...this.#props, totalScore: total };
  }

  /** ODD completeEvaluation(): technical score and compliance are required; the financial score and total only for the weighted methodology. */
  complete(): void {
    this.#assertOpen();
    const missing: string[] = [];
    if (this.#props.technicalScore === null) missing.push("technicalScore");
    if (this.#props.methodology === "WeightedTechnicalFinancial") {
      if (this.#props.financialScore === null) missing.push("financialScore");
      if (this.#props.totalScore === null) missing.push("totalScore");
    }
    if (this.#props.complianceResult === null) missing.push("complianceResult");
    if (missing.length > 0) throw new IncompleteEvaluationException(missing);
    this.#props = { ...this.#props, evaluationStatus: "Completed" };
  }

  /** ODD getEvaluationDetails(): plain data with an ISO date. The only representation handed to other layers. */
  toJSON() {
    return { ...this.#props, evaluationDate: this.#props.evaluationDate.toISOString() };
  }

  #assertOpen(): void {
    if (this.#props.evaluationStatus === "Completed" || this.#props.evaluationStatus === "Approved") throw new EvaluationAlreadyCompletedException();
  }
}

export interface EvaluationQueryInput {
  limit?: number;
  skip?: number;
}
export function normalizeEvaluationQuery(input: EvaluationQueryInput = {}): { limit: number; skip: number } {
  const limit = input.limit ?? 100;
  const skip = input.skip ?? 0;
  const issues: string[] = [];
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_EVALUATION_PAGE_SIZE) issues.push(`limit must be a whole number from 1 to ${MAX_EVALUATION_PAGE_SIZE}`);
  if (!Number.isInteger(skip) || skip < 0) issues.push("skip must be a whole number of 0 or more");
  if (issues.length > 0) throw new InvalidEvaluationScoreException(issues);
  return { limit, skip };
}
