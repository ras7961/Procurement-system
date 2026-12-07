import { z } from "zod";
import { ANALYSIS_TYPES, MAX_ANALYSIS_PAGE_SIZE, MAX_QUESTION_LENGTH, MIN_QUESTION_LENGTH } from "@/entities/AIAnalysis";
import { ApiRequestException } from "./apiResponse";

/** Request validation for the AI decision-support endpoints (shape only). Strict: unknown fields (userId, status, scores, ...) are rejected. */
const id = z.string({ error: () => "must be a string" }).trim().min(1, "is required").max(100, "must be at most 100 characters").regex(/^\S+$/, "must not contain spaces");
const requestSchema = z
  .object({
    analysisType: z.enum(ANALYSIS_TYPES, { error: () => `analysisType must be one of: ${ANALYSIS_TYPES.join(", ")}` }),
    bidId: id.optional(),
  })
  .strict();

export function parseAnalysisRequest(body: Record<string, unknown>): { analysisType: (typeof ANALYSIS_TYPES)[number]; bidId?: string } {
  const result = requestSchema.safeParse(body);
  if (!result.success) {
    const problems = new Set(result.error.issues.map((i) => (i.code === "unrecognized_keys" ? "the request contains fields that are not allowed" : `${i.path.map(String).join(".")} ${i.message}`.trim())));
    throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${[...problems].join("; ")}.`);
  }
  return result.data;
}

export function parseAnalysisListQuery(searchParams: URLSearchParams): { limit?: number; skip?: number } {
  const out: { limit?: number; skip?: number } = {};
  for (const [name, min, max] of [["limit", 1, MAX_ANALYSIS_PAGE_SIZE], ["skip", 0, 1_000_000]] as const) {
    const text = searchParams.get(name);
    if (text === null) continue;
    const value = Number(text);
    if (text.trim() === "" || !Number.isInteger(value) || value < min || value > max) {
      throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} must be a whole number from ${min} to ${max}.`);
    }
    out[name] = value;
  }
  return out;
}

const followUpSchema = z.object({ question: z.string({ error: () => "must be a string" }).trim().min(MIN_QUESTION_LENGTH, `must be at least ${MIN_QUESTION_LENGTH} characters`).max(MAX_QUESTION_LENGTH, `must be at most ${MAX_QUESTION_LENGTH} characters`) }).strict();

/** Request validation for POST /api/ai-analyses/[id]/follow-ups: only `question`. */
export function parseFollowUpRequest(body: Record<string, unknown>): { question: string } {
  const result = followUpSchema.safeParse(body);
  if (!result.success) {
    const problems = new Set(result.error.issues.map((i) => (i.code === "unrecognized_keys" ? "the request contains fields that are not allowed" : `${i.path.map(String).join(".")} ${i.message}`.trim())));
    throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${[...problems].join("; ")}.`);
  }
  return result.data;
}
