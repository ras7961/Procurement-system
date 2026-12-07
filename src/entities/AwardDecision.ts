import { AWARD_DECISIONS, type Award, type AwardDecisionType } from "./Award";
import { InvalidAwardDecisionException } from "./exceptions";

/**
 * AwardDecision (Stage 6C): the immutable, append-only record of ONE human decision on an award. There is no update or delete; an
 * award can have at most one (the decision is terminal). It copies the award's references so the record stays readable on its own,
 * and holds the version before and after for concurrency traceability. It carries no scores or report content.
 *
 * The decision-maker and time are set by the use case from the authenticated server-side context, never from a request body.
 * A justification is required for EVERY decision (the requirements require it for rejection and return; approval is made consistent,
 * which is a documented assumption).
 */
export const MAX_JUSTIFICATION = 2000;
const ID = /^\S{1,100}$/;

export interface AwardDecisionProps {
  decisionId: string;
  awardId: string;
  tenderId: string;
  evaluationReportId: string;
  recommendedBidId: string;
  selectedSupplierId: string;
  decision: AwardDecisionType;
  decidedBy: string;
  decidedAt: Date;
  justification: string;
  awardVersionBefore: number;
  awardVersionAfter: number;
}

export class AwardDecision {
  readonly #p: AwardDecisionProps;
  private constructor(props: AwardDecisionProps) {
    const issues: string[] = [];
    for (const k of ["decisionId", "awardId", "tenderId", "evaluationReportId", "recommendedBidId", "selectedSupplierId", "decidedBy"] as const) {
      if (typeof props?.[k] !== "string" || !ID.test(props[k])) issues.push(`${k} is required`);
    }
    if (!(AWARD_DECISIONS as readonly string[]).includes(props?.decision)) issues.push(`decision must be one of: ${AWARD_DECISIONS.join(", ")}`);
    if (!(props?.decidedAt instanceof Date) || Number.isNaN(props.decidedAt.getTime())) issues.push("decidedAt is invalid");
    const text = typeof props?.justification === "string" ? props.justification.trim() : "";
    if (text === "") issues.push("a justification is required");
    else if (text.length > MAX_JUSTIFICATION) issues.push(`the justification must be at most ${MAX_JUSTIFICATION} characters`);
    if (!Number.isInteger(props?.awardVersionBefore) || props.awardVersionBefore < 1 || props.awardVersionAfter !== props.awardVersionBefore + 1) issues.push("the award versions are inconsistent");
    if (issues.length > 0) throw new InvalidAwardDecisionException(issues);
    this.#p = { ...props, justification: text, decidedAt: new Date(props.decidedAt) };
  }

  /** `awardBefore` is the award as it was read, still PendingApproval; the decision describes its transition to `decision`. */
  static record(input: { decisionId: string; awardBefore: Award; decision: AwardDecisionType; decidedBy: string; now: Date; justification: string }): AwardDecision {
    const a = input?.awardBefore;
    return new AwardDecision({
      decisionId: input?.decisionId, awardId: a?.awardId, tenderId: a?.tenderId, evaluationReportId: a?.evaluationReportId, recommendedBidId: a?.recommendedBidId,
      selectedSupplierId: a?.selectedSupplierId, decision: input?.decision, decidedBy: input?.decidedBy, decidedAt: input?.now, justification: input?.justification,
      awardVersionBefore: a?.version, awardVersionAfter: (a?.version ?? 0) + 1,
    });
  }
  static restore(props: AwardDecisionProps): AwardDecision {
    return new AwardDecision(props);
  }

  get decisionId(): string { return this.#p.decisionId; }
  get awardId(): string { return this.#p.awardId; }
  get tenderId(): string { return this.#p.tenderId; }
  get decision(): AwardDecisionType { return this.#p.decision; }
  get decidedBy(): string { return this.#p.decidedBy; }
  get decidedAt(): Date { return new Date(this.#p.decidedAt); }
  get justification(): string { return this.#p.justification; }
  get evaluationReportId(): string { return this.#p.evaluationReportId; }
  get recommendedBidId(): string { return this.#p.recommendedBidId; }
  get selectedSupplierId(): string { return this.#p.selectedSupplierId; }
  get awardVersionBefore(): number { return this.#p.awardVersionBefore; }
  get awardVersionAfter(): number { return this.#p.awardVersionAfter; }
  toProps(): AwardDecisionProps {
    return { ...this.#p, decidedAt: new Date(this.#p.decidedAt) };
  }
  toJSON() {
    return { ...this.#p, decidedAt: this.#p.decidedAt.toISOString() };
  }
}
