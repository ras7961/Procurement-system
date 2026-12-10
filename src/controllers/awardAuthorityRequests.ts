import { z } from "zod";
import { ApiRequestException } from "./apiResponse";

/**
 * Request validation for authority administration (Stage 6E). Strict: the acting user is ALWAYS the session user, so no actor,
 * assignedBy, status or scope fields are accepted. The scope is a single tender (there is no wildcard or organisation scope).
 */
const id = (name: string) => z.string({ error: () => "must be a string" }).trim().regex(/^\S{1,100}$/, `${name} is not valid`);
const email = z.string({ error: () => "must be a string" }).trim().min(3).max(254).email("must be a valid email");
const assignBody = z.object({
  userId: id("userId").optional(),
  userEmail: email.optional(),
  tenderId: id("tenderId"),
  expiresAt: z.string({ error: () => "must be a date string" }).refine((v) => !Number.isNaN(Date.parse(v)), "must be a valid date").nullable().optional(),
}).strict().superRefine((v, ctx) => {
  const hasId = typeof v.userId === "string" && v.userId.trim() !== "";
  const hasEmail = typeof v.userEmail === "string" && v.userEmail.trim() !== "";
  if (hasId === hasEmail) ctx.addIssue({ code: "custom", path: [hasEmail ? "userEmail" : "userId"], message: "provide either userId or userEmail" });
});
const revokeBody = z.object({ reason: z.string({ error: () => "must be a string" }).trim().min(1, "is required").max(1000, "must be at most 1000 characters") }).strict();

function fail(error: z.ZodError): never {
  const first = error.issues[0];
  throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${first?.path.join(".") || "request"} ${first?.message ?? "is not valid"}.`);
}

export function parseAssignAuthority(body: Record<string, unknown>): { userId?: string; userEmail?: string; tenderId: string; expiresAt: Date | null } {
  const parsed = assignBody.safeParse(body);
  if (!parsed.success) fail(parsed.error);
  return { userId: parsed.data.userId?.trim(), userEmail: parsed.data.userEmail?.trim().toLowerCase(), tenderId: parsed.data.tenderId, expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null };
}
export function parseRevokeAuthority(body: Record<string, unknown>): { reason: string } {
  const parsed = revokeBody.safeParse(body);
  if (!parsed.success) fail(parsed.error);
  return parsed.data;
}
