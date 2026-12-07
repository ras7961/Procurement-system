import { AppError, type AppErrorOptions } from "./AppError";

/**
 * ODD: Contract, ContractMilestone and SupplierPerformance possible exceptions (plus the two the SRS/ODD imply:
 * a duplicate contract for one tender, and a change that lost a concurrent-update race). Messages are safe for users.
 * "Not found" is also what a caller sees for a record outside their scope, so existence is not revealed.
 */
export class ContractNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("ContractNotFoundException", "The requested contract was not found.", "CONTRACT_NOT_FOUND", 404, options);
  }
}
export class InvalidContractDataException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidContractDataException", `The contract data is invalid: ${issues.join("; ")}.`, "INVALID_CONTRACT_DATA", 400, { ...options, details: { ...options?.details, issues } });
  }
}
export class InvalidContractDateException extends AppError {
  constructor(reason: string, options?: AppErrorOptions) {
    super("InvalidContractDateException", `The contract dates are invalid: ${reason}.`, "INVALID_CONTRACT_DATE", 400, options);
  }
}
export class InvalidContractStatusException extends AppError {
  constructor(status: string, operation: string, options?: AppErrorOptions) {
    super("InvalidContractStatusException", `The operation "${operation}" is not allowed while the contract is ${status}.`, "INVALID_CONTRACT_STATUS", 409, { ...options, details: { ...options?.details, status, operation } });
  }
}
/** Contract creation needs an authorized procurement outcome; the tender must be Awarded (ODD TenderNotAwardedException). */
export class TenderNotAwardedException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("TenderNotAwardedException", "A contract can only be created for a tender that has been awarded through an authorized procurement outcome.", "TENDER_NOT_AWARDED", 409, options);
  }
}
/** Stage 6D: the award a contract is requested for is not Approved (Pending, Rejected or ReturnedForReevaluation). */
export class AwardNotApprovedException extends AppError {
  constructor(status: string, options?: AppErrorOptions) {
    super("AwardNotApprovedException", "A contract can only be created from an approved award.", "AWARD_NOT_APPROVED", 409, { ...options, details: { ...options?.details, status } });
  }
}
export type ContractOriginRefusalReason =
  | "DECISION_MISSING" | "DECISION_NOT_APPROVED" | "DECISION_INCONSISTENT" | "TENDER_MISSING" | "REPORT_MISMATCH" | "BID_NOT_FOUND"
  | "BID_TENDER_MISMATCH" | "BID_SUPPLIER_MISMATCH" | "BID_WITHDRAWN" | "SUPPLIER_NOT_FOUND" | "SUPPLIER_INELIGIBLE";
/** Stage 6D: the stored award, decision, report, bid, tender or supplier do not agree, so no contract may be created. The reason is a code, never record data. */
export class ContractOriginInvalidException extends AppError {
  constructor(reason: ContractOriginRefusalReason, options?: AppErrorOptions) {
    super("ContractOriginInvalidException", "The approved award cannot be turned into a contract because its records are missing or inconsistent.", "CONTRACT_ORIGIN_INVALID", 409, { ...options, details: { ...options?.details, reason } });
  }
}
export class DuplicateContractException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DuplicateContractException", "A contract already exists for this tender or award.", "DUPLICATE_CONTRACT", 409, options);
  }
}
export class UnauthorizedContractOperationException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("UnauthorizedContractOperationException", "You are not allowed to perform this contract operation.", "UNAUTHORIZED_CONTRACT_OPERATION", 403, options);
  }
}
/** A conditional write found the record changed by someone else (optimistic concurrency). Nothing was written. */
export class ContractModifiedException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("ContractModifiedException", "The record was changed by someone else. Reload it and try again.", "CONTRACT_MODIFIED", 409, options);
  }
}
export class ContractRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("ContractRepositoryException", "The contract data could not be stored or read.", "CONTRACT_REPOSITORY_ERROR", 500, options);
  }
}
export class MilestoneNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("MilestoneNotFoundException", "The requested milestone was not found.", "MILESTONE_NOT_FOUND", 404, options);
  }
}
export class InvalidMilestoneDataException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidMilestoneDataException", `The milestone data is invalid: ${issues.join("; ")}.`, "INVALID_MILESTONE_DATA", 400, { ...options, details: { ...options?.details, issues } });
  }
}
export class InvalidMilestoneStatusException extends AppError {
  constructor(status: string, operation: string, options?: AppErrorOptions) {
    super("InvalidMilestoneStatusException", `The operation "${operation}" is not allowed while the milestone is ${status}.`, "INVALID_MILESTONE_STATUS", 409, { ...options, details: { ...options?.details, status, operation } });
  }
}
export class PerformanceRecordNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("PerformanceRecordNotFoundException", "The requested performance record was not found.", "PERFORMANCE_RECORD_NOT_FOUND", 404, options);
  }
}
export class InvalidPerformanceDataException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidPerformanceDataException", `The performance data is invalid: ${issues.join("; ")}.`, "INVALID_PERFORMANCE_DATA", 400, { ...options, details: { ...options?.details, issues } });
  }
}
export class InvalidPerformanceStatusException extends AppError {
  constructor(operation: string, options?: AppErrorOptions) {
    super("InvalidPerformanceStatusException", `The operation "${operation}" is not allowed because the performance record is already completed.`, "INVALID_PERFORMANCE_STATUS", 409, options);
  }
}
