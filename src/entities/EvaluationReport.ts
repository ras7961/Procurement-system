import { EvaluationPreconditionException } from "./exceptions";
import type { RankedBid } from "./EvaluationResults";

/**
 * The Evaluation Committee's report and recommendation for ONE tender (approved decision 3). NOT an ODD class.
 * It is the end of this module: status stays "Submitted" (awaiting the separate endorsing body). Nothing here awards, approves,
 * rejects or cancels. `ranking` is a snapshot of the computed results at submission, so the report can be audited later.
 * `recommendedBidId` is null only when no bid qualified. One report per tender (a later approval module decides how a re-evaluation
 * request is handled).
 *
 * STAGE 6F, REPORT VERSIONS. A report is never changed or deleted. A reevaluation of a returned award produces a NEW report of the same
 * tender: `version` 2, 3... with `supersedesReportId` naming the report it replaces and `reevaluationId` the reevaluation that produced
 * it. The report with the highest version is the CURRENT one; the others stay readable as history. Version 1 has no predecessor and no
 * reevaluation. Reports stored before Stage 6F are version 1. `version` equals the evaluation round whose scores the ranking snapshots.
 */
export const REPORT_SUMMARY_MAX_LENGTH = 5000;

export interface EvaluationReportProps {
  reportId: string;
  tenderId: string;
  submittedBy: string;
  submittedAt: Date;
  recommendedBidId: string | null;
  summary: string;
  ranking: RankedBid[];
  status: "Submitted";
  version: number;
  supersedesReportId: string | null;
  reevaluationId: string | null;
}
/** What callers may pass: a plain original report needs none of the Stage 6F fields. */
export type EvaluationReportInput = Omit<EvaluationReportProps, "status" | "version" | "supersedesReportId" | "reevaluationId"> & Partial<Pick<EvaluationReportProps, "version" | "supersedesReportId" | "reevaluationId">>;

export class EvaluationReport {
  readonly #props: EvaluationReportProps;
  private constructor(props: EvaluationReportProps) {
    this.#props = props;
  }

  static submit(input: EvaluationReportInput): EvaluationReport {
    const summary = typeof input.summary === "string" ? input.summary.trim() : "";
    if (summary === "" || summary.length > REPORT_SUMMARY_MAX_LENGTH) {
      throw new EvaluationPreconditionException(`the report summary must be 1 to ${REPORT_SUMMARY_MAX_LENGTH} characters`);
    }
    const version = input.version ?? 1;
    const supersedesReportId = input.supersedesReportId ?? null;
    const reevaluationId = input.reevaluationId ?? null;
    if (!Number.isInteger(version) || version < 1) throw new EvaluationPreconditionException("the report version must be a positive whole number");
    if (version === 1 && (supersedesReportId !== null || reevaluationId !== null)) throw new EvaluationPreconditionException("an original report cannot supersede another or belong to a reevaluation");
    if (version > 1 && (typeof supersedesReportId !== "string" || supersedesReportId === "" || typeof reevaluationId !== "string" || reevaluationId === "")) {
      throw new EvaluationPreconditionException("a replacement report must name the report it supersedes and its reevaluation");
    }
    return new EvaluationReport({ ...input, summary, status: "Submitted", submittedAt: new Date(input.submittedAt.getTime()), version, supersedesReportId, reevaluationId });
  }

  static restore(props: EvaluationReportInput & { status?: "Submitted" }): EvaluationReport {
    return EvaluationReport.submit(props);
  }

  get tenderId() { return this.#props.tenderId; }
  get reportId() { return this.#props.reportId; }
  /** Stage 6B (additive, read-only): the Award module verifies the recommendation against these; it never changes a report. */
  get recommendedBidId(): string | null { return this.#props.recommendedBidId; }
  get submittedBy(): string { return this.#props.submittedBy; }
  get version(): number { return this.#props.version; }
  get supersedesReportId(): string | null { return this.#props.supersedesReportId; }
  get reevaluationId(): string | null { return this.#props.reevaluationId; }
  get ranking(): RankedBid[] { return this.#props.ranking.map((row) => ({ ...row })); }

  toJSON() {
    return { ...this.#props, submittedAt: this.#props.submittedAt.toISOString() };
  }
}
