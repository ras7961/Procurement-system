import { z } from "zod";
import { ApiRequestException } from "./apiResponse";

/** Request validation for award decisions (Stage 6C). ONLY a justification is accepted: no decision-maker, bid, supplier, tender or status. Strict. */
const decisionBody = z.object({ justification: z.string({ error: () => "must be a string" }).trim().min(1, "is required").max(2000, "must be at most 2000 characters") }).strict();

export function parseAwardDecision(body: Record<string, unknown>): { justification: string } {
  const parsed = decisionBody.safeParse(body);
  if (parsed.success) return parsed.data;
  const first = parsed.error.issues[0];
  const field = first?.path.join(".") || "request";
  throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${field} ${first?.message ?? "is not valid"}.`);
}
