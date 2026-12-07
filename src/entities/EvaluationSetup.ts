import { InvalidEvaluationSetupException } from "./exceptions";

/**
 * Evaluation methodology of ONE tender (approved Stage 3 decision 2). NOT an ODD class; the Tender entity deliberately does not
 * model weights, so this record carries them. It is set by the tender's broker (or an Administrator) BEFORE bids exist and cannot
 * change once a bid has been submitted (enforced by the use case; `updatedAt` is also compared with bid dates at evaluation time).
 *
 *   Goods, Works   -> "LowestEvaluatedPrice": a minimum technical score (qualification), then the lowest evaluated price among
 *                     qualified, compliant bids. "Evaluated price" is the bid's financialProposal: no price adjustments are modelled.
 *   Consultancy    -> "WeightedTechnicalFinancial": technicalWeight + financialWeight = 100 (percent), both set by the tender.
 *                     A minimum technical score is optional.
 *
 * STAGE 10.3A, CRITERIA. A tender's methodology may also carry a list of weighted evaluation CRITERIA, defined by the broker (nothing is
 * hard-coded: each tender has its own, possibly none). When there are criteria, each evaluator scores every criterion (0 to its maximum)
 * and the TECHNICAL SCORE is computed from them: sum over criteria of weight x (score / maximum), i.e. 0 to 100 because the weights total
 * 100. The criteria feed the existing technical score; they are not a second scoring system. A tender with no criteria (every tender
 * stored before Stage 10.3A) keeps the original model: the evaluator enters one technical score. The criteria are part of this record, so
 * they are fixed by the same rule: they cannot change once a bid exists.
 * Life-cycle costing and any other method are NOT supported (nothing documents their rules). Scores use a 0 to 100 scale
 * (assumption to confirm): technical and financial scores are 0..100 and the minimum technical score is on the same scale.
 */
export const PROCUREMENT_TYPES = ["Goods", "Works", "Consultancy"] as const;
export type ProcurementType = (typeof PROCUREMENT_TYPES)[number];
export const EVALUATION_METHODS = ["LowestEvaluatedPrice", "WeightedTechnicalFinancial"] as const;
export type EvaluationMethod = (typeof EVALUATION_METHODS)[number];
export const MAX_SCORE = 100;
export const MAX_CRITERIA = 20;
export const CRITERION_NAME_MAX_LENGTH = 120;
export const CRITERION_TEXT_MAX_LENGTH = 1000;

/** One weighted criterion of a tender's methodology. `maxScore` is the highest score an evaluator may give; `weight` is its percentage of the technical score. */
export interface EvaluationCriterion {
  criterionId: string;
  name: string;
  description: string;
  /** Evaluation guidance shown to evaluators (for example what earns a high or a low score). */
  guidance: string;
  maxScore: number;
  weight: number;
}

export interface EvaluationSetupProps {
  tenderId: string;
  procurementType: ProcurementType;
  method: EvaluationMethod;
  minimumTechnicalScore: number | null;
  technicalWeight: number | null;
  financialWeight: number | null;
  /** Stage 10.3A. Empty for a tender without criteria (the original single technical-score model). */
  criteria: EvaluationCriterion[];
  updatedBy: string;
  updatedAt: Date;
}

const inRange = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_SCORE;

/** What callers may pass: `criteria` may be left out (no criteria). */
export type EvaluationSetupInput = Omit<EvaluationSetupProps, "criteria"> & { criteria?: EvaluationCriterion[] };

const isPositiveWithin = (v: unknown, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max;

/** Validates a criteria list on its own (used by the entity and by the use case). Returns every problem found. */
export function criteriaProblems(criteria: readonly EvaluationCriterion[]): string[] {
  const issues: string[] = [];
  if (!Array.isArray(criteria)) return ["criteria must be a list"];
  if (criteria.length > MAX_CRITERIA) issues.push(`at most ${MAX_CRITERIA} criteria are allowed`);
  const ids = new Set<string>();
  const names = new Set<string>();
  let total = 0;
  criteria.forEach((c, i) => {
    const label = `criteria[${i}]`;
    if (typeof c?.criterionId !== "string" || c.criterionId.trim() === "" || c.criterionId.length > 100) issues.push(`${label}.criterionId is required`);
    else if (ids.has(c.criterionId)) issues.push(`${label}.criterionId is duplicated`);
    else ids.add(c.criterionId);
    const name = typeof c?.name === "string" ? c.name.trim() : "";
    if (name === "" || name.length > CRITERION_NAME_MAX_LENGTH) issues.push(`${label}.name must be 1 to ${CRITERION_NAME_MAX_LENGTH} characters`);
    else if (names.has(name.toLowerCase())) issues.push(`${label}.name is duplicated`);
    else names.add(name.toLowerCase());
    for (const key of ["description", "guidance"] as const) {
      if (typeof c?.[key] !== "string" || c[key].length > CRITERION_TEXT_MAX_LENGTH) issues.push(`${label}.${key} must be at most ${CRITERION_TEXT_MAX_LENGTH} characters`);
    }
    if (!isPositiveWithin(c?.maxScore, MAX_SCORE)) issues.push(`${label}.maxScore must be a number above 0 and at most ${MAX_SCORE}`);
    if (!isPositiveWithin(c?.weight, MAX_SCORE)) issues.push(`${label}.weight must be a number above 0 and at most ${MAX_SCORE}`);
    else total += c.weight;
  });
  if (criteria.length > 0 && Math.abs(total - 100) > 1e-9) issues.push("the criteria weights must total 100");
  return issues;
}

export interface CriterionScoreValue {
  criterionId: string;
  score: number;
}

/** The technical score (0 to 100) that the criterion scores give: sum of weight x score / maxScore. Null unless EVERY criterion is scored. */
export function technicalScoreFromCriteria(criteria: readonly EvaluationCriterion[], scores: readonly CriterionScoreValue[]): number | null {
  if (criteria.length === 0) return null;
  let total = 0;
  for (const c of criteria) {
    const given = scores.find((s) => s.criterionId === c.criterionId);
    if (given === undefined) return null;
    total += (c.weight * given.score) / c.maxScore;
  }
  return Math.round(total * 1e6) / 1e6;
}

export class EvaluationSetup {
  readonly #props: EvaluationSetupProps;
  private constructor(props: EvaluationSetupProps) {
    this.#props = props;
  }

  static restore(input: EvaluationSetupInput): EvaluationSetup {
    const props: EvaluationSetupProps = { ...input, criteria: input.criteria ?? [] };
    const issues: string[] = [];
    issues.push(...criteriaProblems(props.criteria));
    if (typeof props.tenderId !== "string" || props.tenderId.trim() === "") issues.push("tenderId is required");
    if (typeof props.updatedBy !== "string" || props.updatedBy.trim() === "") issues.push("updatedBy is required");
    if (!(props.updatedAt instanceof Date) || Number.isNaN(props.updatedAt.getTime())) issues.push("updatedAt is invalid");
    if (!(PROCUREMENT_TYPES as readonly string[]).includes(props.procurementType)) issues.push(`procurementType must be one of: ${PROCUREMENT_TYPES.join(", ")}`);
    if (!(EVALUATION_METHODS as readonly string[]).includes(props.method)) issues.push(`method must be one of: ${EVALUATION_METHODS.join(", ")}`);
    else if ((props.procurementType === "Consultancy") !== (props.method === "WeightedTechnicalFinancial")) {
      issues.push("Goods and Works use LowestEvaluatedPrice; Consultancy uses WeightedTechnicalFinancial");
    }
    if (props.minimumTechnicalScore !== null && !inRange(props.minimumTechnicalScore)) issues.push(`minimumTechnicalScore must be a number from 0 to ${MAX_SCORE}`);
    if (props.method === "LowestEvaluatedPrice") {
      if (props.minimumTechnicalScore === null) issues.push("minimumTechnicalScore is required for Goods and Works");
      if (props.technicalWeight !== null || props.financialWeight !== null) issues.push("weights apply only to Consultancy");
    } else if (props.method === "WeightedTechnicalFinancial") {
      if (!inRange(props.technicalWeight) || !inRange(props.financialWeight)) issues.push(`technicalWeight and financialWeight are required, each from 0 to ${MAX_SCORE}`);
      else if (Math.abs(props.technicalWeight + props.financialWeight - 100) > 1e-9) issues.push("technicalWeight and financialWeight must total 100");
    }
    if (issues.length > 0) throw new InvalidEvaluationSetupException(issues);
    return new EvaluationSetup({ ...props, criteria: props.criteria.map((c) => ({ ...c, name: c.name.trim() })), updatedAt: new Date(props.updatedAt.getTime()) });
  }

  get tenderId() { return this.#props.tenderId; }
  get procurementType() { return this.#props.procurementType; }
  get method() { return this.#props.method; }
  get minimumTechnicalScore() { return this.#props.minimumTechnicalScore; }
  get technicalWeight() { return this.#props.technicalWeight; }
  get financialWeight() { return this.#props.financialWeight; }
  get criteria(): EvaluationCriterion[] { return this.#props.criteria.map((c) => ({ ...c })); }
  /** The user who last configured the methodology (read-only; used by award conflict-of-interest checks). */
  get updatedBy() { return this.#props.updatedBy; }
  get updatedAt() { return new Date(this.#props.updatedAt.getTime()); }

  toJSON() {
    return { ...this.#props, criteria: this.#props.criteria.map((c) => ({ ...c })), updatedAt: this.#props.updatedAt.toISOString() };
  }
}
