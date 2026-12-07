import { AppError, type AppErrorOptions } from "./AppError";

/** Supplier affiliation (Stage 6E) exceptions. Messages are safe for users. */
export class InvalidSupplierAffiliationException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidSupplierAffiliationException", `The supplier affiliation is invalid: ${issues.join("; ")}.`, "INVALID_SUPPLIER_AFFILIATION", 400, { ...options, details: { ...options?.details, issues } });
  }
}
/** The same user is already recorded as affiliated with the same supplier (unique index). */
export class DuplicateSupplierAffiliationException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateSupplierAffiliationException", "This affiliation is already recorded.", "DUPLICATE_SUPPLIER_AFFILIATION", 409, options);
  }
}
export class SupplierAffiliationRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("SupplierAffiliationRepositoryException", "The supplier affiliation could not be stored or read.", "SUPPLIER_AFFILIATION_REPOSITORY_ERROR", 500, options);
  }
}
