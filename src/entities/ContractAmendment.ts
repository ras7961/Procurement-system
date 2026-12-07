import { AMENDABLE_FIELDS } from "./Contract";
import { InvalidContractDataException, InvalidContractDateException } from "./exceptions";

/**
 * Contract amendment (SRS: "record contract amendments"; ODD Contract: "manage approved amendments"). An immutable record of one
 * change to the official terms: the reason, the effective date, and for every changed term the PREVIOUS and NEW value. The
 * contract's current values change, but these records (and the contract's own history) keep what the terms used to be.
 * `sequence` (1, 2, 3, ...) is unique per contract.
 *
 * Open point (reported): the documents mention "approved" amendments but define no approver, so the system records the amendment
 * as made by the authorized staff member and does not add an approval step.
 */
export interface AmendmentChange {
  field: string;
  previousValue: string | number;
  newValue: string | number;
}

export interface ContractAmendmentProps {
  amendmentId: string;
  contractId: string;
  sequence: number;
  reason: string;
  effectiveDate: Date;
  changes: AmendmentChange[];
  recordedBy: string;
  recordedAt: Date;
}

export class ContractAmendment {
  readonly #p: ContractAmendmentProps;

  private constructor(props: ContractAmendmentProps) {
    this.#p = { ...props, effectiveDate: new Date(props.effectiveDate), recordedAt: new Date(props.recordedAt), changes: props.changes.map((c) => ({ ...c })) };
  }

  static record(input: ContractAmendmentProps): ContractAmendment {
    const issues: string[] = [];
    if (typeof input.reason !== "string" || input.reason.trim() === "" || input.reason.length > 2000) issues.push("reason must be 1 to 2000 characters");
    if (!Number.isInteger(input.sequence) || input.sequence < 1) issues.push("sequence must be a positive whole number");
    if (input.changes.length === 0) issues.push("an amendment must change at least one term");
    if (input.changes.some((c) => !(AMENDABLE_FIELDS as readonly string[]).includes(c.field) || c.previousValue === c.newValue)) issues.push("an amendment can only change amendable terms to different values");
    if (issues.length > 0) throw new InvalidContractDataException(issues);
    if (!(input.effectiveDate instanceof Date) || Number.isNaN(input.effectiveDate.getTime())) throw new InvalidContractDateException("effectiveDate must be a valid date");
    return new ContractAmendment({ ...input, reason: input.reason.trim() });
  }

  static restore(props: ContractAmendmentProps): ContractAmendment {
    return new ContractAmendment(props);
  }

  get amendmentId(): string { return this.#p.amendmentId; }
  get contractId(): string { return this.#p.contractId; }
  get sequence(): number { return this.#p.sequence; }

  toProps(): ContractAmendmentProps {
    return { ...this.#p, effectiveDate: new Date(this.#p.effectiveDate), recordedAt: new Date(this.#p.recordedAt), changes: this.#p.changes.map((c) => ({ ...c })) };
  }

  toJSON() {
    const p = this.toProps();
    return { ...p, effectiveDate: p.effectiveDate.toISOString(), recordedAt: p.recordedAt.toISOString() };
  }
}
