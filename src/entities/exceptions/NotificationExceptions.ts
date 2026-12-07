import { AppError, type AppErrorOptions } from "./AppError";

export class InvalidWorkflowEventException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidWorkflowEventException", "The workflow event is invalid.", "INVALID_WORKFLOW_EVENT", 400, { ...options, details: { issues } });
  }
}
export class InvalidNotificationException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidNotificationException", "The notification is invalid.", "INVALID_NOTIFICATION", 400, { ...options, details: { issues } });
  }
}
export class NotificationNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("NotificationNotFoundException", "The notification was not found.", "NOTIFICATION_NOT_FOUND", 404, options);
  }
}
/** A workflow event that can never be processed (a referenced record is gone, the data is inconsistent). Retrying will not help. */
export class WorkflowEventUnprocessableException extends AppError {
  constructor(readonly reason: string, options?: AppErrorOptions) {
    super("WorkflowEventUnprocessableException", "The workflow event cannot be processed.", "WORKFLOW_EVENT_UNPROCESSABLE", 422, { ...options, details: { reason } });
  }
}
export class InvalidAuditEventException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidAuditEventException", "The audit event is invalid.", "INVALID_AUDIT_EVENT", 400, { ...options, details: { issues } });
  }
}
