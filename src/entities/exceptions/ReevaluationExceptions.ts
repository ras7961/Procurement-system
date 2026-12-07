import { AppError, type AppErrorOptions } from "./AppError";

/** Reevaluation (Stage 6F) exceptions. Messages are safe for users: they never name a supplier, bid or person. */
export type ReevaluationRefusalReason =
  | "AWARD_NOT_RETURNED"
  | "DECISION_MISSING"
  | "DECISION_INCONSISTENT"
  | "TENDER_MISSING"
  | "TENDER_NOT_CLOSED"
  | "AWARD_NOT_BASED_ON_CURRENT_REPORT"
  | "REEVALUATION_ALREADY_OPEN";

export class ReevaluationNotAllowedException extends AppError {
  constructor(reason: ReevaluationRefusalReason, options?: AppErrorOptions) {
    super("ReevaluationNotAllowedException", "A reevaluation cannot be started for this award.", "REEVALUATION_NOT_ALLOWED", 409, { ...options, details: { ...options?.details, reason } });
  }
}
export class InvalidReevaluationDataException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidReevaluationDataException", `The reevaluation data is invalid: ${issues.join("; ")}.`, "INVALID_REEVALUATION_DATA", 400, { ...options, details: { ...options?.details, issues } });
  }
}
/** A reevaluation already exists for this award, for this round, or is already open for the tender (unique indexes). */
export class DuplicateReevaluationException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateReevaluationException", "A reevaluation already exists for this award.", "DUPLICATE_REEVALUATION", 409, options);
  }
}
export class ReevaluationRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("ReevaluationRepositoryException", "The reevaluation could not be stored or read.", "REEVALUATION_REPOSITORY_ERROR", 500, options);
  }
}
