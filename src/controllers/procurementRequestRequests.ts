import { z } from "zod";
import { REQUEST_STATUSES, type RequestStatus } from "@/entities/ProcurementRequest";
import { ApiRequestException } from "./apiResponse";
import { parse } from "./contractRequests";

/** Request validation for procurement requests (shape only; rules live in the entity and use case). All schemas are strict: status, owner, version and history can never be supplied. */
const id = z.string({ error: () => "must be a string" }).trim().min(1, "is required").max(100).regex(/^\S+$/, "must not contain spaces");
const text = (max: number) => z.string({ error: () => "must be a string" }).trim().min(1, "is required").max(max, `must be at most ${max} characters`);
const content = { title: text(200), description: text(5000), category: text(100), estimatedBudget: z.number({ error: () => "must be a number" }).finite().positive("must be greater than zero") };
const date = z.string({ error: () => "must be an ISO 8601 date string" }).refine((v) => /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(v) && !Number.isNaN(Date.parse(v)), "must be a valid ISO 8601 date").transform((v) => new Date(v));
const items = z.array(text(1000)).max(100);

const create = z.object({ ...content, brokerId: id.optional() }).strict();
const update = z.object({ title: content.title.optional(), description: content.description.optional(), category: content.category.optional(), estimatedBudget: content.estimatedBudget.optional() }).strict();
const assign = z.object({ brokerId: id }).strict();
const note = z.object({ note: text(2000).optional() }).strict();
const convert = z.object({ submissionDeadline: date, requirements: items.optional(), evaluationCriteria: items.optional() }).strict();

export const parseCreateRequest = (b: Record<string, unknown>) => parse(create, b);
export const parseUpdateRequest = (b: Record<string, unknown>) => parse(update, b, true);
export const parseAssignBroker = (b: Record<string, unknown>) => parse(assign, b);
export const parseRequestNote = (b: Record<string, unknown>) => parse(note, b);
export const parseConvertRequest = (b: Record<string, unknown>) => parse(convert, b);

export function parseRequestListQuery(params: URLSearchParams): { status?: RequestStatus; limit?: number; skip?: number } {
  const out: { status?: RequestStatus; limit?: number; skip?: number } = {};
  const status = params.get("status");
  if (status !== null) {
    if (!(REQUEST_STATUSES as readonly string[]).includes(status)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: status must be one of: ${REQUEST_STATUSES.join(", ")}.`);
    out.status = status as RequestStatus;
  }
  for (const key of ["limit", "skip"] as const) {
    const raw = params.get(key);
    if (raw === null) continue;
    if (!/^\d{1,6}$/.test(raw)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${key} must be a whole number.`);
    out[key] = Number(raw);
  }
  return out;
}
