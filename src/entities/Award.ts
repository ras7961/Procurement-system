import { InvalidAwardDataException, InvalidAwardStatusException } from "./exceptions";

/**
 * Award (Stage 6B): the record that a tender's evaluation outcome is awaiting approval. It is NOT an approval and NOT the tender's
 * Awarded status; nothing here changes a tender or creates a contract.
 *
 * It REFERENCES the authoritative records (tender, evaluation report, recommended bid, selected supplier) and copies none of the
 * scores or report content. The supplier is always the recommended bid's supplier, set by the use case from stored records.
 *
 * STATUS (Stage 6C): PendingApproval -> Approved | Rejected | ReturnedForReevaluation. All three are TERMINAL: a decision is never
 * overwritten and nothing leaves them. "Awarded" is a TENDER status, not an award status. A returned or rejected award is kept as it
 * is; a replacement pending award can only be prepared from a NEW evaluation report (the award repository allows one award per
 * report), and today Stage 3 allows only one report per tender, so a replacement is not possible until a reevaluation workflow exists.
 * The four references are immutable: there are no setters. Only status, updatedAt and version change, only through applyDecision().
 * The decision itself (who, when, why) lives in the append-only AwardDecision record, not here.
 *
 * `version` and `updatedAt` follow the other entities (optimistic concurrency); they only matter once a later stage can update an award.
 */
export const AWARD_STATUSES = ["PendingApproval", "Approved", "Rejected", "ReturnedForReevaluation"] as const;
export const AWARD_DECISIONS = ["Approved", "Rejected", "ReturnedForReevaluation"] as const;
export type AwardDecisionType = (typeof AWARD_DECISIONS)[number];
export type AwardStatus = (typeof AWARD_STATUSES)[number];
export const AWARD_STATUS_TRANSITIONS: Readonly<Record<AwardStatus, readonly AwardStatus[]>> = {
  PendingApproval: ["Approved", "Rejected", "ReturnedForReevaluation"],
  Approved: [],
  Rejected: [],
  ReturnedForReevaluation: [],
};
export const MAX_AWARD_PAGE_SIZE = 100;
export const DEFAULT_AWARD_PAGE_SIZE = 20;

export interface AwardProps {
  awardId: string;
  tenderId: string;
  evaluationReportId: string;
  recommendedBidId: string;
  selectedSupplierId: string;
  status: AwardStatus;
  createdAt: Date;
  createdBy: string;
  updatedAt: Date;
  version: number;
}

const ID = /^\S{1,100}$/;
const REQUIRED = ["awardId", "tenderId", "evaluationReportId", "recommendedBidId", "selectedSupplierId", "createdBy"] as const;

export class Award {
  #p: AwardProps;
  private constructor(props: AwardProps) {
    const issues: string[] = [];
    for (const key of REQUIRED) if (typeof props?.[key] !== "string" || !ID.test(props[key])) issues.push(`${key} is required`);
    if (!(AWARD_STATUSES as readonly string[]).includes(props?.status)) issues.push(`status must be one of: ${AWARD_STATUSES.join(", ")}`);
    if (!(props?.createdAt instanceof Date) || Number.isNaN(props.createdAt.getTime())) issues.push("createdAt is invalid");
    if (!(props?.updatedAt instanceof Date) || Number.isNaN(props.updatedAt.getTime())) issues.push("updatedAt is invalid");
    if (!Number.isInteger(props?.version) || props.version < 1) issues.push("version must be a positive whole number");
    if (issues.length > 0) throw new InvalidAwardDataException(issues);
    this.#p = { ...props, createdAt: new Date(props.createdAt), updatedAt: new Date(props.updatedAt) };
  }

  /** A new award always starts PendingApproval at version 1. The caller (the use case) must already have verified every reference. */
  static create(input: { awardId: string; tenderId: string; evaluationReportId: string; recommendedBidId: string; selectedSupplierId: string; createdBy: string; now: Date }): Award {
    return new Award({
      awardId: input?.awardId, tenderId: input?.tenderId, evaluationReportId: input?.evaluationReportId, recommendedBidId: input?.recommendedBidId,
      selectedSupplierId: input?.selectedSupplierId, status: "PendingApproval", createdAt: input?.now, createdBy: input?.createdBy, updatedAt: input?.now, version: 1,
    });
  }

  static restore(props: AwardProps): Award {
    return new Award(props);
  }

  /** PendingApproval -> a decision status, once. Updates status, updatedAt and version only; every reference stays as it was. */
  applyDecision(decision: AwardDecisionType, now: Date): void {
    if (!(AWARD_DECISIONS as readonly string[]).includes(decision)) throw new InvalidAwardDataException([`decision must be one of: ${AWARD_DECISIONS.join(", ")}`]);
    if (!this.canTransitionTo(decision)) throw new InvalidAwardStatusException(this.#p.status, `record the decision ${decision}`);
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new InvalidAwardDataException(["the decision time is invalid"]);
    this.#p = { ...this.#p, status: decision, updatedAt: new Date(now), version: this.#p.version + 1 };
  }

  /** Only PendingApproval has transitions. */
  canTransitionTo(next: AwardStatus): boolean {
    return AWARD_STATUS_TRANSITIONS[this.#p.status].includes(next);
  }

  get awardId(): string { return this.#p.awardId; }
  get tenderId(): string { return this.#p.tenderId; }
  get evaluationReportId(): string { return this.#p.evaluationReportId; }
  get recommendedBidId(): string { return this.#p.recommendedBidId; }
  get selectedSupplierId(): string { return this.#p.selectedSupplierId; }
  get status(): AwardStatus { return this.#p.status; }
  get createdBy(): string { return this.#p.createdBy; }
  get version(): number { return this.#p.version; }

  toProps(): AwardProps {
    return { ...this.#p, createdAt: new Date(this.#p.createdAt), updatedAt: new Date(this.#p.updatedAt) };
  }
  toJSON() {
    return { ...this.#p, createdAt: this.#p.createdAt.toISOString(), updatedAt: this.#p.updatedAt.toISOString() };
  }
}
