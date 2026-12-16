import { z } from "zod";
import { COMPLIANCE_STATUSES } from "@/entities/Bid";
import { CONFLICT_DETAILS_MAX_LENGTH } from "@/entities/CommitteeAssignment";
import { CRITERION_COMMENT_MAX_LENGTH, EVALUATION_COMMENTS_MAX_LENGTH, EVIDENCE_REFERENCE_MAX_LENGTH, MAX_EVALUATION_PAGE_SIZE } from "@/entities/Evaluation";
import { REPORT_SUMMARY_MAX_LENGTH } from "@/entities/EvaluationReport";
import { CRITERION_NAME_MAX_LENGTH, CRITERION_TEXT_MAX_LENGTH, MAX_CRITERIA, MAX_SCORE, PROCUREMENT_TYPES } from "@/entities/EvaluationSetup";
import type { ScoreChanges } from "@/usecases/evaluation/BidEvaluationUseCase";
import type { SetMethodologyInput } from "@/usecases/evaluation/EvaluationSetupUseCase";
import { ApiRequestException } from "./apiResponse";

/**
 * Request validation for the evaluation, methodology and committee endpoints (shape, presence and length only; business rules stay in
 * the entities and use cases). Strict schemas reject unknown fields, so a client can never send evaluatorId, userId, role, status,
 * totalScore, methodology, tenderId (in a body that does not name it) or any other protected field. Identity always comes from the session.
 */
const text = z.string({ error: (issue) => (issue.input === undefined ? "is required" : "must be a string") });
const id = text.trim().min(1, "is required").max(100, "must be at most 100 characters").regex(/^\S+$/, "must not contain spaces");
const email = text.trim().toLowerCase().min(1, "is required").max(254, "must be at most 254 characters").regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "must be a valid email address");
const num = (label: string) => z.number({ error: () => `${label} must be a number` }).finite(`${label} must be finite`).min(0, `${label} must be 0 or more`).max(MAX_SCORE, `${label} must be at most ${MAX_SCORE}`);

function parse<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const problems = new Set<string>();
  for (const issue of result.error.issues) {
    problems.add(issue.code === "unrecognized_keys" ? "the request contains fields that are not allowed" : `${issue.path.map(String).join(".")} ${issue.message}`.trim());
  }
  throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${[...problems].join("; ")}.`);
}

const assignSchema = z
  .object({ evaluatorEmail: email.optional(), evaluatorId: id.optional() })
  .strict()
  .refine((data) => (data.evaluatorEmail === undefined) !== (data.evaluatorId === undefined), { message: "provide either evaluatorEmail or evaluatorId", path: ["evaluatorEmail"] });
const declarationSchema = z.object({ hasConflict: z.boolean({ error: () => "hasConflict must be true or false" }), details: text.max(CONFLICT_DETAILS_MAX_LENGTH, `must be at most ${CONFLICT_DETAILS_MAX_LENGTH} characters`).optional() }).strict();
const methodologySchema = z
  .object({
    procurementType: z.enum(PROCUREMENT_TYPES, { error: () => `procurementType must be one of: ${PROCUREMENT_TYPES.join(", ")}` }),
    minimumTechnicalScore: num("minimumTechnicalScore").nullable().optional(),
    technicalWeight: num("technicalWeight").nullable().optional(),
    financialWeight: num("financialWeight").nullable().optional(),
    criteria: z
      .array(
        z
          .object({
            name: text.trim().min(1, "is required").max(CRITERION_NAME_MAX_LENGTH, `must be at most ${CRITERION_NAME_MAX_LENGTH} characters`),
            description: text.max(CRITERION_TEXT_MAX_LENGTH, `must be at most ${CRITERION_TEXT_MAX_LENGTH} characters`).optional(),
            guidance: text.max(CRITERION_TEXT_MAX_LENGTH, `must be at most ${CRITERION_TEXT_MAX_LENGTH} characters`).optional(),
            maxScore: num("maxScore").optional(),
            weight: num("weight"),
          })
          .strict(),
      )
      .max(MAX_CRITERIA, `at most ${MAX_CRITERIA} criteria are allowed`)
      .optional(),
  })
  .strict();
const createEvaluationSchema = z.object({ bidId: id }).strict();
const scoresSchema = z
  .object({
    technicalScore: num("technicalScore").optional(),
    financialScore: num("financialScore").optional(),
    complianceResult: z.enum(COMPLIANCE_STATUSES, { error: () => `complianceResult must be one of: ${COMPLIANCE_STATUSES.join(", ")}` }).optional(),
    comments: text.max(EVALUATION_COMMENTS_MAX_LENGTH, `must be at most ${EVALUATION_COMMENTS_MAX_LENGTH} characters`).optional(),
    criterionScores: z
      .array(
        z
          .object({
            criterionId: id,
            score: num("score"),
            comment: text.max(CRITERION_COMMENT_MAX_LENGTH, `must be at most ${CRITERION_COMMENT_MAX_LENGTH} characters`).optional(),
            evidenceReference: text.max(EVIDENCE_REFERENCE_MAX_LENGTH, `must be at most ${EVIDENCE_REFERENCE_MAX_LENGTH} characters`).optional(),
          })
          .strict(),
      )
      .min(1, "must contain at least one score")
      .max(MAX_CRITERIA, `at most ${MAX_CRITERIA} scores are allowed`)
      .optional(),
  })
  .strict();
const reportSchema = z
  .object({
    recommendedBidId: id.nullable(),
    summary: text.trim().min(1, "is required").max(REPORT_SUMMARY_MAX_LENGTH, `must be at most ${REPORT_SUMMARY_MAX_LENGTH} characters`),
  })
  .strict();

const deadlineSchema = z.object({ deadline: z.string().trim().min(1).max(40).nullable() }).strict();
export const parseDeadlineRequest = (body: Record<string, unknown>) => parse(deadlineSchema, body);
export const parseAssignRequest = (body: Record<string, unknown>) => parse(assignSchema, body);
export const parseDeclarationRequest = (body: Record<string, unknown>) => parse(declarationSchema, body);
export const parseCreateEvaluationRequest = (body: Record<string, unknown>) => parse(createEvaluationSchema, body);
const deliberationSchema = z
  .object({ kind: z.string().trim().min(1).max(40), note: z.string().min(1).max(2100), bidId: z.string().trim().min(1).max(100).nullable().optional(), criterionId: z.string().trim().min(1).max(100).nullable().optional() })
  .strict();
export const parseDeliberationRequest = (body: Record<string, unknown>) => parse(deliberationSchema, body);
export const parseReportRequest = (body: Record<string, unknown>) => parse(reportSchema, body);

export function parseMethodologyRequest(body: Record<string, unknown>): Omit<SetMethodologyInput, "actingUserId" | "tenderId"> {
  return parse(methodologySchema, body);
}

export function parseScoresRequest(body: Record<string, unknown>): ScoreChanges {
  const data = parse(scoresSchema, body);
  const changes = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) as ScoreChanges;
  if (Object.keys(changes).length === 0) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: at least one field to update is required.");
  return changes;
}

/** Validates GET /api/evaluations query parameters. */
export function parseListEvaluationsRequest(searchParams: URLSearchParams, actingUserId: string) {
  const tenderId = searchParams.get("tenderId");
  if (tenderId === null || !/^\S{1,100}$/.test(tenderId)) {
    throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: tenderId is required (1 to 100 characters, no spaces).");
  }
  const input: { actingUserId: string; tenderId: string; limit?: number; skip?: number } = { actingUserId, tenderId };
  const limitText = searchParams.get("limit");
  if (limitText !== null) {
    const limit = Number(limitText);
    if (limitText.trim() === "" || !Number.isInteger(limit) || limit < 1 || limit > MAX_EVALUATION_PAGE_SIZE) {
      throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: limit must be a whole number from 1 to ${MAX_EVALUATION_PAGE_SIZE}.`);
    }
    input.limit = limit;
  }
  const skipText = searchParams.get("skip");
  if (skipText !== null) {
    const skip = Number(skipText);
    if (skipText.trim() === "" || !Number.isInteger(skip) || skip < 0) {
      throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: skip must be a whole number of 0 or more.");
    }
    input.skip = skip;
  }
  return input;
}

const emptySchema = z.object({}).strict();
/** POST /api/awards/[id]/reevaluation takes NO body fields: the award id is in the URL; tender, report, round and reason come from stored records. */
export function parseReevaluationRequest(body: Record<string, unknown>): Record<string, never> {
  return parse(emptySchema, body) as Record<string, never>;
}

/** Optional `?name=` positive whole number (a report version or an evaluation round). Anything else is a 400. */
export function parseOptionalPositiveInteger(searchParams: URLSearchParams, name: "version" | "round"): number | undefined {
  const raw = searchParams.get(name);
  if (raw === null) return undefined;
  const value = Number(raw);
  if (!/^\d{1,6}$/.test(raw) || !Number.isInteger(value) || value < 1) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} must be a whole number of 1 or more.`);
  return value;
}
