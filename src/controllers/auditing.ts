import type { AuditDetails, AuditOutcome } from "@/entities/AuditEvent";
import type { AuditRecorder } from "@/usecases/audit/AuditRecorder";
import type { SessionAuthenticator } from "./SessionAuthenticator";

/**
 * Stage 13: records an audit event for each audited controller method WITHOUT touching the use cases.
 *
 * `withAudit(controller, plan, deps)` returns a wrapper that behaves exactly like the controller (same methods, same responses) and,
 * after each planned method returns, records who did what to which record with what outcome:
 *   - 2xx            -> Success
 *   - 401 / 403 / 429 -> Denied (the actor is null when nobody was signed in)
 *   - 5xx            -> Failed
 *   - other 4xx (validation, not found, conflict) -> not recorded: nothing was done and nothing was refused for authority reasons.
 * The actor comes ONLY from the session (never from the request body) and is resolved BEFORE the call, so a logout (which revokes the
 * session) is still attributed. Recording never throws and never changes the response. Nothing from the request or response body is stored
 * except the ids and the few scalar fields a plan names in `details`.
 */
export interface AuditSpec {
  action: string;
  entityType: string;
  /** Entity id from a path argument of the controller method (0 = the first argument after the request). */
  idArg?: number;
  /** Entity id from the JSON response body, as a dotted path (for example "tender.tenderId"). */
  idFrom?: string;
  /** Scalar details taken from the JSON response body: { detailKey: "dotted.path" }. */
  detailsFrom?: Record<string, string>;
  /** The actor is the user in the response (login), because nobody was signed in before the call. */
  actorFromResponse?: boolean;
  /** Record 401/403/429 refusals too (default true). */
  recordDenied?: boolean;
}
export type AuditPlan<T> = { [K in keyof T]?: AuditSpec };

export interface AuditActor { userId: string | null; name: string | null; role: string | null }
export interface AuditDeps {
  recorder: Pick<AuditRecorder, "record">;
  sessions: Pick<SessionAuthenticator, "authenticate">;
  now?: () => Date;
  /** The longest a response waits for the audit write (default 1500 ms). The write itself carries on in the background, so a slow or unavailable audit store never holds a request up. */
  maxWaitMs?: number;
}

const dig = (value: unknown, path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o !== null && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), value);
const asScalar = (v: unknown): string | number | boolean | null | undefined => (v === null || ["string", "number", "boolean"].includes(typeof v) ? (v as string | number | boolean | null) : undefined);

async function readBody(response: Response): Promise<unknown> {
  try { return (await response.clone().json()) as unknown; } catch { return undefined; }
}
const asActor = (u: unknown): AuditActor | null => {
  if (u === null || typeof u !== "object") return null;
  const r = u as Record<string, unknown>;
  return typeof r.userId === "string" ? { userId: r.userId, name: typeof r.fullName === "string" ? r.fullName : null, role: typeof r.roleName === "string" ? r.roleName : null } : null;
};

export function withAudit<T extends object>(target: T, plan: AuditPlan<T>, deps: AuditDeps): T {
  const now = deps.now ?? (() => new Date());
  const cache = new Map<PropertyKey, unknown>();
  return new Proxy(target, {
    get(obj, prop) {
      const value = Reflect.get(obj, prop, obj) as unknown;
      const spec = (plan as Record<PropertyKey, AuditSpec | undefined>)[prop];
      if (typeof value !== "function" || spec === undefined) return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(obj) : value;
      if (!cache.has(prop)) {
        cache.set(prop, async (...args: unknown[]): Promise<Response> => {
          const request = args[0] as Request;
          let actor: AuditActor | null = null;
          if (!spec.actorFromResponse) {
            try { actor = asActor(await deps.sessions.authenticate(request)); } catch { actor = null; }
          }
          const response = (await (value as (...a: unknown[]) => Promise<Response>).apply(obj, args));
          try { await record(spec, args, response, actor, deps, now); } catch { /* auditing must never change the response */ }
          return response;
        });
      }
      return cache.get(prop);
    },
  });
}

async function record(spec: AuditSpec, args: unknown[], response: Response, actorBefore: AuditActor | null, deps: AuditDeps, now: () => Date): Promise<void> {
  const status = response.status;
  let outcome: AuditOutcome;
  if (status >= 200 && status < 300) outcome = "Success";
  else if ((status === 401 || status === 403 || status === 429) && spec.recordDenied !== false) outcome = "Denied";
  else if (status >= 500) outcome = "Failed";
  else return;

  let actor = actorBefore;
  let body: unknown;
  if (outcome === "Success" && (spec.idFrom || spec.detailsFrom || spec.actorFromResponse)) body = await readBody(response);
  if (spec.actorFromResponse && outcome === "Success") actor = asActor(dig(body, "data.user"));

  const argId = spec.idArg !== undefined ? args[1 + spec.idArg] : undefined;
  const fromBody = spec.idFrom && body !== undefined ? dig(body, `data.${spec.idFrom}`) : undefined;
  const entityId = typeof argId === "string" ? argId : typeof fromBody === "string" ? fromBody : null;

  const details: AuditDetails = {};
  if (body !== undefined && spec.detailsFrom) {
    for (const [key, path] of Object.entries(spec.detailsFrom)) { const v = asScalar(dig(body, `data.${path}`)); if (v !== undefined) details[key] = v; }
  }
  const write = deps.recorder.record({
    actorUserId: actor?.userId ?? null, actorName: actor?.name ?? null, actorRole: actor?.role ?? null,
    action: spec.action, entityType: spec.entityType, entityId, outcome, occurredAt: now(), details,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, deps.maxWaitMs ?? 1500); timer.unref?.(); });
  try { await Promise.race([write.then(() => undefined, () => undefined), limit]); } finally { clearTimeout(timer); }
}
