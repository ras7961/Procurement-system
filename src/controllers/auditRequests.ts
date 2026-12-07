import { AUDIT_OUTCOMES, type AuditOutcome } from "@/entities/AuditEvent";
import { MAX_AUDIT_PAGE_SIZE } from "@/usecases/audit/AuditTrailUseCase";
import { ApiRequestException } from "./apiResponse";

const bad = (message: string) => new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${message}`);
const text = (params: URLSearchParams, name: string, pattern: RegExp): string | undefined => {
  const v = params.get(name);
  if (v === null || v === "") return undefined;
  if (!pattern.test(v)) throw bad(`${name} is not valid.`);
  return v;
};
const whole = (params: URLSearchParams, name: string, min: number, max: number): number | undefined => {
  const t = params.get(name);
  if (t === null || t === "") return undefined;
  const n = Number(t);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
};
const date = (params: URLSearchParams, name: string): Date | undefined => {
  const t = params.get(name);
  if (t === null || t === "") return undefined;
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) throw bad(`${name} must be a date.`);
  return d;
};

/** Strict query validation for GET /api/audit-events: unknown parameters are refused. */
export function parseAuditListQuery(params: URLSearchParams) {
  const allowed = new Set(["actorUserId", "action", "entityType", "entityId", "outcome", "from", "to", "limit", "skip"]);
  for (const key of params.keys()) if (!allowed.has(key)) throw bad(`unknown parameter "${key}".`);
  const outcome = params.get("outcome");
  if (outcome !== null && outcome !== "" && !(AUDIT_OUTCOMES as readonly string[]).includes(outcome)) throw bad(`outcome must be one of: ${AUDIT_OUTCOMES.join(", ")}.`);
  const id = /^[^\s]{1,200}$/;
  const from = date(params, "from");
  const to = date(params, "to");
  if (from && to && from > to) throw bad("from must not be after to.");
  const out = {
    actorUserId: text(params, "actorUserId", id), action: text(params, "action", /^[a-z][a-z0-9_.]{1,80}$/), entityType: text(params, "entityType", /^[a-z][a-z0-9_]{0,59}$/),
    entityId: text(params, "entityId", id), outcome: (outcome || undefined) as AuditOutcome | undefined, from, to,
    limit: whole(params, "limit", 1, MAX_AUDIT_PAGE_SIZE), skip: whole(params, "skip", 0, 1_000_000),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as { [K in keyof typeof out]?: NonNullable<(typeof out)[K]> };
}
