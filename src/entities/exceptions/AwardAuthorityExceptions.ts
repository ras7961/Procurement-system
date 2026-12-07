import { AppError, type AppErrorOptions } from "./AppError";

/** Award Approval Authority exceptions. Messages are safe for users and never reveal why a specific official was refused. */
export class AwardAuthorityNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AwardAuthorityNotFoundException", "The requested award approval authority was not found.", "AWARD_AUTHORITY_NOT_FOUND", 404, options);
  }
}
export class InvalidAwardAuthorityDataException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidAwardAuthorityDataException", `The award approval authority data is invalid: ${issues.join("; ")}.`, "INVALID_AWARD_AUTHORITY_DATA", 400, { ...options, details: { ...options?.details, issues } });
  }
}
export class InvalidAwardAuthorityStatusException extends AppError {
  constructor(status: string, operation: string, options?: AppErrorOptions) {
    super("InvalidAwardAuthorityStatusException", `The operation "${operation}" is not allowed while the authority is ${status}.`, "INVALID_AWARD_AUTHORITY_STATUS", 409, { ...options, details: { ...options?.details, status, operation } });
  }
}
/** The same official already holds an active authority for the same scope (unique index, so concurrent assignments cannot both succeed). */
export class DuplicateAwardAuthorityException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateAwardAuthorityException", "This official already holds an active approval authority for this scope. Revoke it first.", "DUPLICATE_AWARD_AUTHORITY", 409, options);
  }
}
export type AwardAuthorityDenialReason =
  | "INVALID_INPUT"
  | "USER_NOT_FOUND"
  | "USER_NOT_ELIGIBLE"
  | "TENDER_NOT_FOUND"
  | "NO_ACTIVE_AUTHORITY"
  | "AUTHORITY_EXPIRED"
  | "SCOPE_MISMATCH"
  | "ORGANIZATION_MISMATCH";
/** Validation failed: the official may NOT approve awards for this tender. The reason is machine-readable detail for logs and callers, not part of the message. */
export class AwardAuthorityDeniedException extends AppError {
  constructor(reason: AwardAuthorityDenialReason, options?: AppErrorOptions) {
    super("AwardAuthorityDeniedException", "The official does not hold a valid award approval authority for this tender.", "AWARD_AUTHORITY_DENIED", 403, { ...options, details: { ...options?.details, reason } });
  }
}
export class AwardAuthorityModifiedException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AwardAuthorityModifiedException", "The authority was changed by someone else. Reload it and try again.", "AWARD_AUTHORITY_MODIFIED", 409, options);
  }
}
export class AwardAuthorityRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AwardAuthorityRepositoryException", "The award approval authority could not be stored or read.", "AWARD_AUTHORITY_REPOSITORY_ERROR", 500, options);
  }
}
