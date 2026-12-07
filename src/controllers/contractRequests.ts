import { z } from "zod";
import { CONTRACT_STATUSES } from "@/entities/Contract";
import { ApiRequestException } from "./apiResponse";

/** Request validation for contract administration (shape only; business rules live in the entities and use cases). All schemas are strict. */
const id = z.string({ error: () => "must be a string" }).trim().min(1, "is required").max(100).regex(/^\S+$/, "must not contain spaces");
const text = (max: number) => z.string({ error: () => "must be a string" }).trim().min(1, "is required").max(max, `must be at most ${max} characters`);
const money = z.number({ error: () => "must be a number" }).finite();
const date = z
  .string({ error: () => "must be an ISO 8601 date string" })
  .refine((v) => /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(v) && !Number.isNaN(Date.parse(v)), "must be a valid ISO 8601 date")
  .transform((v) => new Date(v));
const refs = z.array(text(200)).min(1).max(20);
const score = z.number({ error: () => "must be a number" }).min(0).max(100);

const terms = {
  contractTitle: text(200),
  contractDescription: text(5000),
  contractAmount: money,
  startDate: date,
  endDate: date,
  termsAndConditions: text(20000),
};

/** The award id is the ONLY reference. tenderId, supplierId, bidId and anything else about the winner are refused (strict), because they come from the stored award. */
const createContract = z.object({ awardId: id, ...terms }).strict();
const updateContract = z.object(Object.fromEntries(Object.entries(terms).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof terms]: z.ZodOptional<(typeof terms)[K]> }).strict();
const statusChange = z.object({ action: z.enum(["activate", "suspend", "resume", "terminate", "complete"]), reason: text(2000).optional() }).strict();
const amendment = z
  .object({
    reason: text(2000),
    effectiveDate: date,
    changes: z.object({ contractAmount: money.optional(), endDate: date.optional(), termsAndConditions: text(20000).optional(), contractDescription: text(5000).optional() }).strict(),
  })
  .strict();
const milestoneCreate = z.object({ milestoneName: text(200), description: text(2000), dueDate: date, paymentAmount: money }).strict();
const milestoneUpdate = z.object({ milestoneName: text(200).optional(), description: text(2000).optional(), paymentAmount: money.optional(), dueDate: date.optional(), reason: text(2000).optional() }).strict();
const milestoneProgress = z
  .object({ action: z.enum(["start", "submit-deliverable", "verify", "approve", "reject"]), notes: text(2000).optional(), evidenceReferences: refs.optional() })
  .strict();
const performance = z
  .object({
    deliveryScore: score.optional(), qualityScore: score.optional(), complianceScore: score.optional(), communicationScore: score.optional(),
    comments: z.string().trim().max(2000).optional(), evidenceReferences: z.array(text(200)).max(20).optional(),
  })
  .strict();

export function parse<T>(schema: z.ZodType<T>, body: Record<string, unknown>, nonEmpty = false): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const problems = new Set(result.error.issues.map((i) => (i.code === "unrecognized_keys" ? "the request contains fields that are not allowed" : `${i.path.map(String).join(".")} ${i.message}`.trim())));
    throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${[...problems].join("; ")}.`);
  }
  if (nonEmpty && Object.keys(result.data as object).length === 0) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: at least one field must be provided.");
  return result.data;
}

export const parseCreateContract = (b: Record<string, unknown>) => parse(createContract, b);
export const parseUpdateContract = (b: Record<string, unknown>) => parse(updateContract, b, true);
export const parseStatusChange = (b: Record<string, unknown>) => parse(statusChange, b);
export const parseAmendment = (b: Record<string, unknown>) => {
  const value = parse(amendment, b);
  if (Object.keys(value.changes).length === 0) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: changes must contain at least one term.");
  return value;
};
export const parseMilestoneCreate = (b: Record<string, unknown>) => parse(milestoneCreate, b);
export const parseMilestoneUpdate = (b: Record<string, unknown>) => parse(milestoneUpdate, b, true);
export const parseMilestoneProgress = (b: Record<string, unknown>) => parse(milestoneProgress, b);
export const parsePerformance = (b: Record<string, unknown>) => parse(performance, b);

export function parseContractListQuery(params: URLSearchParams): { status?: (typeof CONTRACT_STATUSES)[number]; limit?: number; skip?: number } {
  const out: { status?: (typeof CONTRACT_STATUSES)[number]; limit?: number; skip?: number } = {};
  const status = params.get("status");
  if (status !== null) {
    if (!(CONTRACT_STATUSES as readonly string[]).includes(status)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: status must be one of: ${CONTRACT_STATUSES.join(", ")}.`);
    out.status = status as (typeof CONTRACT_STATUSES)[number];
  }
  for (const [name, min, max] of [["limit", 1, 100], ["skip", 0, 1_000_000]] as const) {
    const t = params.get(name);
    if (t === null) continue;
    const v = Number(t);
    if (t.trim() === "" || !Number.isInteger(v) || v < min || v > max) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} must be a whole number from ${min} to ${max}.`);
    out[name] = v;
  }
  return out;
}
