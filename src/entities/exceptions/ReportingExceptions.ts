import { AppError } from "./AppError";

/** A dashboard/report request with a bad date, time zone or report name. The message lists what is wrong and never echoes input back verbatim. */
export class InvalidReportRequestException extends AppError {
  constructor(issues: string[]) {
    super("InvalidReportRequestException", `The report request is invalid: ${issues.join("; ")}.`, "INVALID_REPORT_REQUEST", 400, { details: { issues } });
  }
}
/** The report does not exist, OR the caller's role may not run it: both look the same on purpose. */
export class ReportNotFoundException extends AppError {
  constructor() {
    super("ReportNotFoundException", "The report was not found.", "REPORT_NOT_FOUND", 404);
  }
}
