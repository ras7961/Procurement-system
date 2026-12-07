import { InvalidSupplierAffiliationException } from "./exceptions";

/**
 * Supplier affiliation (Stage 6E): a recorded, persisted statement that a USER ACCOUNT is connected to a SUPPLIER (an owner, employee,
 * director, adviser, relative...). It exists because the only other link, Supplier.userId, ties a supplier profile to ONE account, so an
 * official of any role who is connected to a bidder in another way could not otherwise be identified.
 *
 * It is NOT a role, a permission or an approval of anything. Its only effect: the user is excluded from deciding awards of tenders on
 * which that supplier submitted a bid (any bid, withdrawn included). Records are append-only (never edited or deleted, so history
 * stays reliable), unique per (supplier, user), and carry who recorded them and when. `basis` is a short free-text description of the
 * relationship (not validated against any legal taxonomy: that is an institutional decision).
 */
export const MAX_AFFILIATION_BASIS = 500;
const ID = /^\S{1,100}$/;

export interface SupplierAffiliationProps {
  affiliationId: string;
  supplierId: string;
  userId: string;
  basis: string;
  recordedBy: string;
  recordedAt: Date;
}

export class SupplierAffiliation {
  readonly #props: SupplierAffiliationProps;
  private constructor(props: SupplierAffiliationProps) {
    this.#props = props;
  }
  static record(input: Omit<SupplierAffiliationProps, "recordedAt"> & { now: Date }): SupplierAffiliation {
    return SupplierAffiliation.restore({ affiliationId: input?.affiliationId, supplierId: input?.supplierId, userId: input?.userId, basis: input?.basis, recordedBy: input?.recordedBy, recordedAt: input?.now });
  }
  static restore(props: SupplierAffiliationProps): SupplierAffiliation {
    const issues: string[] = [];
    for (const key of ["affiliationId", "supplierId", "userId", "recordedBy"] as const) if (typeof props?.[key] !== "string" || !ID.test(props[key])) issues.push(`${key} is required`);
    if (typeof props?.basis !== "string" || props.basis.trim() === "" || props.basis.length > MAX_AFFILIATION_BASIS) issues.push(`basis is required (at most ${MAX_AFFILIATION_BASIS} characters)`);
    if (!(props?.recordedAt instanceof Date) || Number.isNaN(props.recordedAt.getTime())) issues.push("recordedAt is invalid");
    if (issues.length > 0) throw new InvalidSupplierAffiliationException(issues);
    return new SupplierAffiliation({ ...props, basis: props.basis.trim(), recordedAt: new Date(props.recordedAt.getTime()) });
  }
  get affiliationId() { return this.#props.affiliationId; }
  get supplierId() { return this.#props.supplierId; }
  get userId() { return this.#props.userId; }
  toProps(): SupplierAffiliationProps { return { ...this.#props, recordedAt: new Date(this.#props.recordedAt.getTime()) }; }
  toJSON() { return this.toProps(); }
}
