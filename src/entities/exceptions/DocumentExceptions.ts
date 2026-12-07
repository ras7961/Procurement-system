import { AppError, type AppErrorOptions } from "./AppError";

export class InvalidProcurementDocumentException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidProcurementDocumentException", "The document record is invalid.", "INVALID_PROCUREMENT_DOCUMENT", 400, { ...options, details: { issues } });
  }
}
/** Not found, OR not visible to the caller: both look exactly the same on purpose. */
export class DocumentNotFoundException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DocumentNotFoundException", "The document was not found.", "DOCUMENT_NOT_FOUND", 404, options);
  }
}
/** The uploaded file was refused. `reason` is a safe, fixed sentence; it never echoes file content. */
export class DocumentRejectedException extends AppError {
  constructor(code: "FILE_EMPTY" | "FILE_TOO_LARGE" | "FILE_TYPE_NOT_ALLOWED" | "FILE_CONTENT_MISMATCH" | "FILE_MALFORMED" | "FILENAME_INVALID" | "CATEGORY_NOT_ALLOWED", message: string, httpStatus: 400 | 413 | 415 | 422 = 422) {
    super("DocumentRejectedException", message, code, httpStatus);
  }
}
/** The entity exists and the caller may see it, but its state does not allow this document change (closed tender, decided award...). */
export class DocumentChangeNotAllowedException extends AppError {
  constructor(reason: string) {
    super("DocumentChangeNotAllowedException", `Documents cannot be changed here: ${reason}.`, "DOCUMENT_CHANGE_NOT_ALLOWED", 409);
  }
}
export class DocumentStorageException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DocumentStorageException", "The document storage is unavailable. Nothing was changed.", "DOCUMENT_STORAGE_UNAVAILABLE", 503, options);
  }
}
/** Stored bytes no longer match the recorded checksum (or are missing). The content is NOT returned. */
export class DocumentIntegrityException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("DocumentIntegrityException", "The stored document could not be verified.", "DOCUMENT_INTEGRITY_FAILED", 500, options);
  }
}
