import { InvalidReevaluationDataException } from "./exceptions";

/**
 * Reevaluation (Stage 6F): the record that the Evaluation Committee is re-doing the evaluation of a tender because the award built on its
 * current report was RETURNED FOR REEVALUATION. It links:
 *   - the returned award and its immutable return decision (`awardId`, `decisionId`),
 *   - the report being reconsidered (`previousReportId`, always the tender's current report when the reevaluation opens),
 *   - the new evaluation ROUND (`round` = previous report version + 1), whose evaluations and report are NEW records,
 *   - the reason: a copy of the return decision's justification (never client input),
 *   - who opened it and when, and, once done, the replacement report (`replacementReportId`, `completedAt`).
 * It changes nothing that already exists: not the returned award, not its decision, not the old report, not any old evaluation.
 *
 * STATUS: Open -> Completed (final). It completes when the replacement report is stored. Everything but status, replacementReportId and
 * completedAt is immutable (no setters). There is one reevaluation per returned award, one per (tender, round) and at most one Open per tender.
 */
export const REEVALUATION_STATUSES = ["Open", "Completed"] as const;
export type ReevaluationStatus = (typeof REEVALUATION_STATUSES)[number];
const ID = /^\S{1,100}$/;
const REQUIRED = ["reevaluationId", "tenderId", "awardId", "decisionId", "previousReportId", "initiatedBy"] as const;

export interface ReevaluationProps {
  reevaluationId: string;
  tenderId: string;
  round: number;
  awardId: string;
  decisionId: string;
  previousReportId: string;
  reason: string;
  initiatedBy: string;
  initiatedAt: Date;
  status: ReevaluationStatus;
  replacementReportId: string | null;
  completedAt: Date | null;
}

export class Reevaluation {
  #p: ReevaluationProps;
  private constructor(props: ReevaluationProps) {
    const issues: string[] = [];
    for (const key of REQUIRED) if (typeof props?.[key] !== "string" || !ID.test(props[key])) issues.push(`${key} is required`);
    if (!Number.isInteger(props?.round) || props.round < 2) issues.push("round must be a whole number of 2 or more");
    if (typeof props?.reason !== "string" || props.reason.trim() === "") issues.push("reason is required");
    if (!(REEVALUATION_STATUSES as readonly string[]).includes(props?.status)) issues.push("status is invalid");
    if (!(props?.initiatedAt instanceof Date) || Number.isNaN(props.initiatedAt.getTime())) issues.push("initiatedAt is invalid");
    if (props?.status === "Open" && (props.replacementReportId !== null || props.completedAt !== null)) issues.push("an open reevaluation has no replacement report");
    if (props?.status === "Completed" && (typeof props.replacementReportId !== "string" || !ID.test(props.replacementReportId) || !(props.completedAt instanceof Date))) issues.push("a completed reevaluation names its replacement report");
    if (issues.length > 0) throw new InvalidReevaluationDataException(issues);
    this.#p = { ...props, initiatedAt: new Date(props.initiatedAt), completedAt: props.completedAt ? new Date(props.completedAt) : null };
  }

  /** Opens a reevaluation. The caller (the use case) has verified the award, its decision and the report from stored records. */
  static open(input: { reevaluationId: string; tenderId: string; round: number; awardId: string; decisionId: string; previousReportId: string; reason: string; initiatedBy: string; now: Date }): Reevaluation {
    return new Reevaluation({
      reevaluationId: input?.reevaluationId, tenderId: input?.tenderId, round: input?.round, awardId: input?.awardId, decisionId: input?.decisionId,
      previousReportId: input?.previousReportId, reason: input?.reason, initiatedBy: input?.initiatedBy, initiatedAt: input?.now,
      status: "Open", replacementReportId: null, completedAt: null,
    });
  }
  static restore(props: ReevaluationProps): Reevaluation {
    return new Reevaluation(props);
  }

  /** Open -> Completed, once, naming the report that replaced the previous one. */
  complete(replacementReportId: string, now: Date): void {
    if (this.#p.status !== "Open") throw new InvalidReevaluationDataException(["the reevaluation is already completed"]);
    if (typeof replacementReportId !== "string" || !ID.test(replacementReportId) || replacementReportId === this.#p.previousReportId) throw new InvalidReevaluationDataException(["a different replacement report is required"]);
    this.#p = { ...this.#p, status: "Completed", replacementReportId, completedAt: new Date(now) };
  }

  get reevaluationId() { return this.#p.reevaluationId; }
  get tenderId() { return this.#p.tenderId; }
  get round() { return this.#p.round; }
  get awardId() { return this.#p.awardId; }
  get decisionId() { return this.#p.decisionId; }
  get previousReportId() { return this.#p.previousReportId; }
  get reason() { return this.#p.reason; }
  get initiatedBy() { return this.#p.initiatedBy; }
  get status() { return this.#p.status; }
  get replacementReportId() { return this.#p.replacementReportId; }

  toProps(): ReevaluationProps {
    return { ...this.#p, initiatedAt: new Date(this.#p.initiatedAt), completedAt: this.#p.completedAt ? new Date(this.#p.completedAt) : null };
  }
  toJSON() {
    return { ...this.#p, initiatedAt: this.#p.initiatedAt.toISOString(), completedAt: this.#p.completedAt ? this.#p.completedAt.toISOString() : null };
  }
}
