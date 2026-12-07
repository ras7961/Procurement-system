/** Pure helpers for the Administrator audit-log screen (Stage 13). */
export interface AuditEventDto {
  eventId: string; occurredAt: string; actorUserId: string | null; actorName: string | null; actorRole: string | null;
  action: string; entityType: string; entityId: string | null; outcome: "Success" | "Denied" | "Failed"; details: Record<string, string | number | boolean | null>;
}
export const AUDIT_OUTCOMES = ["Success", "Denied", "Failed"] as const;
export interface AuditFilters { action: string; entityType: string; entityId: string; outcome: string; from: string; to: string }
export const EMPTY_FILTERS: AuditFilters = { action: "", entityType: "", entityId: "", outcome: "", from: "", to: "" };

/** Action groups offered in the filter (the part before the dot). */
export const ENTITY_TYPES = ["user", "tender", "bid", "supplier", "award", "award_authority", "contract", "milestone", "document", "evaluation"] as const;

/** Why a filter is not usable, or null. */
export function filterProblem(f: AuditFilters): string | null {
  if (f.action.trim() !== "" && !/^[a-z][a-z0-9_.]{1,80}$/.test(f.action.trim())) return "Action looks like tender.publish (lower case, with a dot).";
  if (f.from !== "" && f.to !== "" && f.from > f.to) return "The start date must not be after the end date.";
  return null;
}

/** Query parameters for GET /api/audit-events. Dates are whole days: from the start of the "from" day to the end of the "to" day (local time). */
export function toParams(f: AuditFilters): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["action", "entityType", "entityId", "outcome"] as const) if (f[key].trim() !== "") out[key] = f[key].trim();
  if (f.from !== "") out.from = new Date(`${f.from}T00:00:00`).toISOString();
  if (f.to !== "") out.to = new Date(`${f.to}T23:59:59.999`).toISOString();
  return out;
}

/** "Ann (Administrator)", or "Not signed in" when nobody was identified. */
export const actorLabel = (e: Pick<AuditEventDto, "actorName" | "actorRole" | "actorUserId">) =>
  e.actorUserId === null ? "Not signed in" : `${e.actorName ?? e.actorUserId}${e.actorRole ? ` (${e.actorRole})` : ""}`;
/** "status: Published, roleName: Supplier" */
export const detailsLabel = (d: AuditEventDto["details"]) => Object.entries(d).map(([k, v]) => `${k}: ${String(v)}`).join(", ");
export const outcomeBadge = (o: string) => (o === "Success" ? "badge-ok" : o === "Denied" ? "badge-warn" : "badge-danger");
