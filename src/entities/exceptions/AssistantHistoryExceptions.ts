import { AppError, type AppErrorOptions } from "./AppError";

/** Stage 27: the per-user assistant history. Messages name fields only, never submitted content. */
export class InvalidAssistantHistoryException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidAssistantHistoryException", `The assistant history entry is invalid: ${issues.join("; ")}.`, "INVALID_ASSISTANT_HISTORY", 400, { ...options, details: { ...options?.details, issues } });
  }
}
export class AssistantHistoryNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AssistantHistoryNotFoundException", "That assistant answer was not found in your saved history.", "ASSISTANT_HISTORY_NOT_FOUND", 404, options);
  }
}
export class AssistantHistoryRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AssistantHistoryRepositoryException", "The assistant history could not be stored or read.", "ASSISTANT_HISTORY_REPOSITORY_ERROR", 500, options);
  }
}
