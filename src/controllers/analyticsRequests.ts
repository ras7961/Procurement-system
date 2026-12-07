import { z } from "zod";
import { ApiRequestException } from "./apiResponse";

/** Request validation for the dashboard and reports (Stage 9). Only the period and the report name come from the client; scope, role and user never do. */
const period = z.object({
  from: z.string({ error: () => "must be a date written YYYY-MM-DD" }).max(10).optional(),
  to: z.string({ error: () => "must be a date written YYYY-MM-DD" }).max(10).optional(),
  timeZone: z.string({ error: () => "must be an IANA time zone name" }).max(64).optional(),
}).strict();
const reportId = z.string().regex(/^[a-z][a-z-]{1,40}$/, "is not a valid report name");

function fail(error: z.ZodError): never {
  const problems = new Set(error.issues.map((i) => (i.code === "unrecognized_keys" ? "the request contains parameters that are not allowed" : `${i.path.map(String).join(".")} ${i.message}`.trim())));
  throw new ApiRequestException("INVALID_REPORT_REQUEST", `The report request is invalid: ${[...problems].join("; ")}.`);
}

export function parsePeriodQuery(params: URLSearchParams): { from?: string; to?: string; timeZone?: string } {
  const seen = new Set<string>();
  for (const key of params.keys()) { if (seen.has(key)) throw new ApiRequestException("INVALID_REPORT_REQUEST", "The report request is invalid: a parameter was given more than once."); seen.add(key); }
  const r = period.safeParse(Object.fromEntries(params.entries()));
  if (!r.success) fail(r.error);
  return r.data;
}

export function parseReportId(value: string): string {
  const r = reportId.safeParse(value);
  if (!r.success) throw new ApiRequestException("REPORT_NOT_FOUND", "The report was not found.", 404);
  return r.data;
}
