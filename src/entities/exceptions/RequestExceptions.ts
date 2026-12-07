import { AppError, type AppErrorOptions } from "./AppError";

/** Stage 18: procurement requests. Messages are safe to show to users: they name fields and statuses, never submitted values. */
export class ProcurementRequestNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("ProcurementRequestNotFoundException", "The requested procurement request was not found.", "REQUEST_NOT_FOUND", 404, options);
  }
}
export class InvalidProcurementRequestException extends AppError {
  readonly issues: string[];
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidProcurementRequestException", `The procurement request is invalid: ${issues.join("; ")}.`, "INVALID_REQUEST_DATA", 400, { ...options, details: { ...options?.details, issues } });
    this.issues = issues;
  }
}
export class InvalidRequestStatusException extends AppError {
  constructor(status: string, operation: string, options?: AppErrorOptions) {
    super("InvalidRequestStatusException", `The operation "${operation}" is not allowed while the request is ${status}.`, "INVALID_REQUEST_STATUS", 409, { ...options, details: { ...options?.details, status, operation } });
  }
}
export class ProcurementRequestRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("ProcurementRequestRepositoryException", "The procurement request could not be stored or read.", "REQUEST_REPOSITORY_ERROR", 500, options);
  }
}
export class ProcurementRequestModifiedException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("ProcurementRequestModifiedException", "The request was changed by someone else. Reload it and try again.", "REQUEST_MODIFIED", 409, options);
  }
}
