import { AppError, type AppErrorOptions } from "./AppError";

export class AwardNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AwardNotFoundException", "The requested award was not found.", "AWARD_NOT_FOUND", 404, options);
  }
}
export class InvalidAwardDataException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidAwardDataException", `The award data is invalid: ${issues.join("; ")}.`, "INVALID_AWARD_DATA", 400, { ...options, details: { ...options?.details, issues } });
  }
}
export type AwardPreconditionReason =
  | "EVALUATION_REPORT_NOT_FOUND"
  | "REPORT_TENDER_MISMATCH"
  | "REPORT_INCOMPLETE"
  | "NO_RECOMMENDED_BID"
  | "RECOMMENDATION_NOT_TOP_RANKED"
  | "BID_NOT_FOUND"
  | "BID_TENDER_MISMATCH"
  | "BID_WITHDRAWN"
  | "SUPPLIER_MISMATCH"
  | "SUPPLIER_NOT_FOUND"
  | "SUPPLIER_INELIGIBLE";
/** A record the award depends on is missing or does not satisfy the Stage 3 rules. The message is safe to show; `details.reason` is the machine-readable cause. */
export class AwardPreconditionException extends AppError {
  constructor(reason: AwardPreconditionReason, explanation: string, options?: AppErrorOptions) {
    super("AwardPreconditionException", `An award cannot be created: ${explanation}.`, "AWARD_PRECONDITION_FAILED", 409, { ...options, details: { ...options?.details, reason } });
  }
}
/** The tender already has a pending award (unique partial index, so concurrent creations cannot both succeed). */
export class DuplicateAwardException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateAwardException", "This tender already has a pending award.", "DUPLICATE_AWARD", 409, options);
  }
}
export class AwardRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AwardRepositoryException", "The award could not be stored or read.", "AWARD_REPOSITORY_ERROR", 500, options);
  }
}

export class InvalidAwardStatusException extends AppError {
  constructor(status: string, operation: string, options?: AppErrorOptions) {
    super("InvalidAwardStatusException", `The operation "${operation}" is not allowed while the award is ${status}.`, "INVALID_AWARD_STATUS", 409, { ...options, details: { ...options?.details, status, operation } });
  }
}
/** Someone else changed the award first (version-conditional write lost). */
export class AwardModifiedException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AwardModifiedException", "The award was changed by someone else. Reload it and try again.", "AWARD_MODIFIED", 409, options);
  }
}
export class InvalidAwardDecisionException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidAwardDecisionException", `The award decision is invalid: ${issues.join("; ")}.`, "INVALID_AWARD_DECISION", 400, { ...options, details: { ...options?.details, issues } });
  }
}
/** An award can be decided once; the decision record is unique per award. */
export class DuplicateAwardDecisionException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateAwardDecisionException", "This award has already been decided.", "DUPLICATE_AWARD_DECISION", 409, options);
  }
}
/**
 * Why a decision was refused (a category only: never a supplier, bid or person is named).
 *   TENDER_BROKER, EVALUATION_PARTICIPANT (committee member, evaluation author, report submitter),
 *   EVALUATION_SETUP_PARTICIPANT (assigned or removed committee members, configured the evaluation methodology),
 *   BIDDER_AFFILIATED (the official is the account of, or a recorded affiliate of, a supplier that bid on the tender, withdrawn bids included).
 */
export type AwardDecisionRefusalReason = "TENDER_BROKER" | "EVALUATION_PARTICIPANT" | "EVALUATION_SETUP_PARTICIPANT" | "BIDDER_AFFILIATED";
/** Separation of duties: the official may not decide on this tender, although their authority is valid. */
export class AwardDecisionNotPermittedException extends AppError {
  constructor(reason: AwardDecisionRefusalReason, options?: AppErrorOptions) {
    super("AwardDecisionNotPermittedException", "You may not decide on this award because of your involvement in the tender.", "AWARD_DECISION_NOT_PERMITTED", 403, { ...options, details: { ...options?.details, reason } });
  }
}
/** The award no longer matches the tender, report, bid or supplier it was prepared from. Nothing was changed. */
export class AwardInconsistentException extends AppError {
  constructor(explanation: string, options?: AppErrorOptions) {
    super("AwardInconsistentException", `The award cannot be decided: ${explanation}.`, "AWARD_INCONSISTENT", 409, options);
  }
}
/**
 * A decision was recorded but its effects (the award update and, for an approval, the tender) were not fully applied (standalone
 * MongoDB, decision-first ordering). Nothing is lost or ambiguous: reconcile() completes it, automatically on the next decision attempt.
 */
export class AwardApprovalIncompleteException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AwardApprovalIncompleteException", "The award decision was recorded but could not be fully applied yet. It will be completed by the reconciliation step.", "AWARD_APPROVAL_INCOMPLETE", 500, options);
  }
}
