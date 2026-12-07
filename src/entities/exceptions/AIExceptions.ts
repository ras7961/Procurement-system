import { AppError, type AppErrorOptions } from "./AppError";

/**
 * ODD: AIAnalysis, AIAnalysisRepositoryInterface, AIServiceInterface and AIServiceAdapter possible exceptions.
 * Messages are safe to show to users: they never echo prompts, bid content, provider responses, URLs or keys. Provider detail goes in `cause`/`details` (logged only).
 */

/** Also used when an analysis is outside what the caller may see, so its existence is not revealed. */
export class AIAnalysisNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AIAnalysisNotFoundException", "The requested AI analysis was not found.", "AI_ANALYSIS_NOT_FOUND", 404, options);
  }
}

export class InvalidAnalysisInputException extends AppError {
  constructor(reason: string, options?: AppErrorOptions) {
    super("InvalidAnalysisInputException", `The AI analysis cannot be requested: ${reason}.`, "INVALID_ANALYSIS_INPUT", 400, options);
  }
}

export class AIModelUnavailableException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AIModelUnavailableException", "The AI assistant is not available right now. Evaluation can continue without it.", "AI_MODEL_UNAVAILABLE", 503, options);
  }
}

export class AnalysisTimeoutException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AnalysisTimeoutException", "The AI assistant took too long to respond. Please try again later.", "AI_ANALYSIS_TIMEOUT", 504, options);
  }
}

/**
 * Stage 22: the request (instructions + sources + question) does not fit in the context the llama-server can give ONE request. Nothing was
 * truncated and nothing was sent to the model. The message is user-friendly and carries no numbers, paths or server detail (those go in `details`).
 */
export class AIContextExceededException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AIContextExceededException", "The documents contain more information than the AI can process at once. Reduce the documents or try a smaller request.", "AI_CONTEXT_TOO_LARGE", 422, options);
  }
}

export class AIProcessingException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AIProcessingException", "The AI assistant could not complete the analysis.", "AI_PROCESSING_ERROR", 502, options);
  }
}

/** The model answered, but not in the required structure (or with nothing usable). */
export class AIResponseValidationException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AIResponseValidationException", "The AI assistant returned a response that could not be validated, so it was discarded.", "AI_RESPONSE_INVALID", 502, options);
  }
}

export class AIAnalysisRepositoryException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AIAnalysisRepositoryException", "The AI analysis could not be stored or read.", "AI_ANALYSIS_REPOSITORY_ERROR", 500, options);
  }
}
