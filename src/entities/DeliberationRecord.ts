import { InvalidDeliberationRecordException } from "./exceptions";

/**
 * Stage 10.3A. NOT an ODD class: one entry of the committee's collective discussion about a tender. It is APPEND-ONLY and never edited
 * or deleted, so the discussion is a faithful history. It records what the committee said; it does not force agreement and changes no
 * score (individual evaluations are untouched). Optionally it concerns one bid and one criterion (a flagged discrepancy).
 */
export const DELIBERATION_KINDS = ["Discrepancy review", "Deliberation note"] as const;
export type DeliberationKind = (typeof DELIBERATION_KINDS)[number];
export const DELIBERATION_NOTE_MAX_LENGTH = 2000;

export interface DeliberationRecordProps {
  recordId: string;
  tenderId: string;
  round: number;
  bidId: string | null;
  criterionId: string | null;
  kind: DeliberationKind;
  note: string;
  recordedBy: string;
  recordedAt: Date;
}

export class DeliberationRecord {
  readonly #p: DeliberationRecordProps;
  private constructor(props: DeliberationRecordProps) {
    this.#p = props;
  }

  static record(input: Omit<DeliberationRecordProps, "recordedAt" | "bidId" | "criterionId"> & { bidId?: string | null; criterionId?: string | null; now: Date }): DeliberationRecord {
    const { now, ...rest } = input;
    return DeliberationRecord.restore({ ...rest, bidId: input.bidId ?? null, criterionId: input.criterionId ?? null, recordedAt: now });
  }

  static restore(props: DeliberationRecordProps): DeliberationRecord {
    const issues: string[] = [];
    for (const key of ["recordId", "tenderId", "recordedBy"] as const) if (typeof props?.[key] !== "string" || props[key].trim() === "") issues.push(`${key} is required`);
    if (!Number.isInteger(props?.round) || props.round < 1) issues.push("round must be a positive integer");
    if (!(DELIBERATION_KINDS as readonly unknown[]).includes(props?.kind)) issues.push(`kind must be one of: ${DELIBERATION_KINDS.join(", ")}`);
    const note = typeof props?.note === "string" ? props.note.trim() : "";
    if (note === "" || note.length > DELIBERATION_NOTE_MAX_LENGTH) issues.push(`note must be 1 to ${DELIBERATION_NOTE_MAX_LENGTH} characters`);
    for (const key of ["bidId", "criterionId"] as const) if (props?.[key] !== null && (typeof props?.[key] !== "string" || props[key]!.trim() === "")) issues.push(`${key} must be an id or null`);
    if (props?.criterionId !== null && props?.bidId === null) issues.push("a criterion can only be discussed together with its bid");
    if (!(props?.recordedAt instanceof Date) || Number.isNaN(props.recordedAt.getTime())) issues.push("recordedAt is invalid");
    if (issues.length > 0) throw new InvalidDeliberationRecordException(issues);
    return new DeliberationRecord({ ...props, note, recordedAt: new Date(props.recordedAt) });
  }

  get recordId() { return this.#p.recordId; }
  get tenderId() { return this.#p.tenderId; }
  get round() { return this.#p.round; }
  get bidId() { return this.#p.bidId; }
  get criterionId() { return this.#p.criterionId; }
  get kind() { return this.#p.kind; }
  get note() { return this.#p.note; }
  get recordedBy() { return this.#p.recordedBy; }
  get recordedAt() { return new Date(this.#p.recordedAt); }

  toJSON() {
    return { ...this.#p, recordedAt: this.#p.recordedAt.toISOString() };
  }
}
