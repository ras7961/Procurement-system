import { AppError, type AppErrorOptions } from "./AppError";

/**
 * ODD: Evaluation, EvaluationRepositoryInterface and BidEvaluationUseCase possible exceptions
 * (EvaluationNotFoundException, InvalidEvaluationScoreException, IncompleteEvaluationException,
 * EvaluationAlreadyCompletedException) plus EvaluationRepositoryException for storage failures and
 * BidNotEligibleForEvaluationException (not named in the ODD; needed to refuse withdrawn bids). Messages never echo submitted values.
 */

/** Also used when an evaluation is outside what the caller may see, so its existence is not revealed. */
export class EvaluationNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("EvaluationNotFoundException", "The requested evaluation was not found.", "EVALUATION_NOT_FOUND", 404, options);
  }
}

export class InvalidEvaluationScoreException extends AppError {
  readonly issues: string[];
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidEvaluationScoreException", `The evaluation data is invalid: ${issues.join("; ")}.`, "INVALID_EVALUATION_SCORE", 400, {
      ...options,
      details: { ...options?.details, issues },
    });
    this.issues = issues;
  }
}

export class IncompleteEvaluationException extends AppError {
  constructor(missing: string[], options?: AppErrorOptions) {
    super("IncompleteEvaluationException", `The evaluation cannot be completed: ${missing.join(", ")} not recorded.`, "INCOMPLETE_EVALUATION", 409, {
      ...options,
      details: { ...options?.details, missing },
    });
  }
}

export class EvaluationAlreadyCompletedException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("EvaluationAlreadyCompletedException", "The evaluation is already completed and cannot be changed.", "EVALUATION_ALREADY_COMPLETED", 409, options);
  }
}

/** A withdrawn bid (or any bid for which Bid.isEligibleForEvaluation() is false) can never be evaluated. */
export class BidNotEligibleForEvaluationException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("BidNotEligibleForEvaluationException", "This bid is not eligible for evaluation.", "BID_NOT_ELIGIBLE_FOR_EVALUATION", 409, options);
  }
}

export class EvaluationRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("EvaluationRepositoryException", "The evaluation could not be stored or read.", "EVALUATION_REPOSITORY_ERROR", 500, options);
  }
}

/** ODD UnauthorizedEvaluatorException: the user is not an assigned, conflict-free member for this tender, or the evaluation is not theirs. */
export class UnauthorizedEvaluatorException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("UnauthorizedEvaluatorException", "You are not authorized to evaluate for this tender.", "UNAUTHORIZED_EVALUATOR", 403, options);
  }
}

export class CommitteeAssignmentNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("CommitteeAssignmentNotFoundException", "The committee assignment was not found.", "COMMITTEE_ASSIGNMENT_NOT_FOUND", 404, options);
  }
}

export class DuplicateCommitteeAssignmentException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateCommitteeAssignmentException", "This user already has a committee assignment record for this tender.", "DUPLICATE_COMMITTEE_ASSIGNMENT", 409, options);
  }
}

/** The assignment request itself is not allowed (wrong role, inactive user, bad data). */
export class InvalidCommitteeAssignmentException extends AppError {
  readonly issues: string[];
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidCommitteeAssignmentException", `The committee assignment is invalid: ${issues.join("; ")}.`, "INVALID_COMMITTEE_ASSIGNMENT", 400, {
      ...options,
      details: { ...options?.details, issues },
    });
    this.issues = issues;
  }
}

export class InvalidEvaluationSetupException extends AppError {
  readonly issues: string[];
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidEvaluationSetupException", `The evaluation methodology is invalid: ${issues.join("; ")}.`, "INVALID_EVALUATION_SETUP", 400, {
      ...options,
      details: { ...options?.details, issues },
    });
    this.issues = issues;
  }
}

/** Criteria and weights may not change once bids exist (or the tender has left Draft/Published). */
export class EvaluationSetupLockedException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("EvaluationSetupLockedException", "The evaluation methodology can no longer be changed for this tender.", "EVALUATION_SETUP_LOCKED", 409, options);
  }
}

export class EvaluationSetupNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("EvaluationSetupNotFoundException", "No evaluation methodology has been defined for this tender.", "EVALUATION_SETUP_NOT_FOUND", 404, options);
  }
}

/** A precondition of the evaluation process is not met (committee too small, tender not closed, setup changed late, report exists...). */
export class EvaluationPreconditionException extends AppError {
  constructor(reason: string, options?: AppErrorOptions) {
    super("EvaluationPreconditionException", `The evaluation cannot proceed: ${reason}.`, "EVALUATION_PRECONDITION_FAILED", 409, {
      ...options,
      details: { ...options?.details, reason },
    });
  }
}

export class DuplicateEvaluationException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateEvaluationException", "You have already created an evaluation for this bid.", "DUPLICATE_EVALUATION", 409, options);
  }
}

export class EvaluationReportNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("EvaluationReportNotFoundException", "No evaluation report has been submitted for this tender.", "EVALUATION_REPORT_NOT_FOUND", 404, options);
  }
}

/** A deliberation record is not valid (bad kind, empty or over-long note, unknown reference). */
export class InvalidDeliberationRecordException extends AppError {
  readonly issues: string[];
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidDeliberationRecordException", `The deliberation record is invalid: ${issues.join("; ")}.`, "INVALID_DELIBERATION_RECORD", 400, {
      ...options,
      details: { ...options?.details, issues },
    });
    this.issues = issues;
  }
}
