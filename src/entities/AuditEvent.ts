import { InvalidAuditEventException } from "./exceptions";

/**
 * AuditEvent (Stage 13): an append-only record of WHO did WHAT to WHICH record, WHEN, and with what OUTCOME.
 *
 * It records the action and the identifiers involved, never the content: no scores, prices, bid or document text, justification text,
 * passwords, tokens or cookies. `details` holds a few short scalar facts (for example a status change) and any key that looks like a
 * secret is rejected, so a careless caller cannot put one in. Once written an event is never changed or deleted (the repository has no
 * update or delete operation). It is evidence, not an instruction: it changes nothing in the procurement.
 *
 * The actor's name and role are copied at the time of the action, so the record stays readable if the account is later renamed.
 */
export const AUDIT_OUTCOMES = ["Success", "Denied", "Failed"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** e.g. "tender.publish", "auth.login", "award.approve". */
export const AUDIT_ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$/;
const ID = /^[^\s]{1,200}$/;
const SENSITIVE_KEY = /pass|secret|token|cookie|hash|authorization/i;
const MAX_DETAILS = 10;

export type AuditDetails = Record<string, string | number | boolean | null>;

export interface AuditEventInput {
  actorUserId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  outcome: AuditOutcome;
  occurredAt: Date;
  details?: AuditDetails;
}
export interface AuditEventProps extends Omit<AuditEventInput, "details"> { eventId: string; details: AuditDetails }

const shortText = (v: unknown, max: number) => v === null || (typeof v === "string" && v.length <= max);

export class AuditEvent {
  readonly #p: AuditEventProps;
  private constructor(props: AuditEventProps) {
    const issues: string[] = [];
    if (typeof props?.eventId !== "string" || !ID.test(props.eventId)) issues.push("eventId is required");
    if (props?.actorUserId !== null && (typeof props?.actorUserId !== "string" || !ID.test(props.actorUserId))) issues.push("actorUserId must be a user id or null");
    if (!shortText(props?.actorName, 200)) issues.push("actorName is invalid");
    if (!shortText(props?.actorRole, 100)) issues.push("actorRole is invalid");
    if (typeof props?.action !== "string" || !AUDIT_ACTION_PATTERN.test(props.action)) issues.push("action is invalid");
    if (typeof props?.entityType !== "string" || !/^[a-z][a-z0-9_]{0,59}$/.test(props.entityType)) issues.push("entityType is invalid");
    if (props?.entityId !== null && (typeof props?.entityId !== "string" || !ID.test(props.entityId))) issues.push("entityId must be an id or null");
    if (!(AUDIT_OUTCOMES as readonly unknown[]).includes(props?.outcome)) issues.push("outcome is invalid");
    if (!(props?.occurredAt instanceof Date) || Number.isNaN(props.occurredAt.getTime())) issues.push("occurredAt is invalid");
    const details = props?.details;
    if (details === null || typeof details !== "object" || Array.isArray(details)) issues.push("details must be an object");
    else {
      const entries = Object.entries(details);
      if (entries.length > MAX_DETAILS) issues.push("details has too many entries");
      for (const [key, value] of entries) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) issues.push(`details key ${key} is invalid`);
        else if (SENSITIVE_KEY.test(key)) issues.push(`details key ${key} is not allowed`);
        else if (!(value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) || (typeof value === "string" && value.length <= 200))) issues.push(`details value for ${key} is invalid`);
      }
    }
    if (issues.length > 0) throw new InvalidAuditEventException(issues);
    this.#p = { ...props, occurredAt: new Date(props.occurredAt), details: { ...props.details } };
  }

  static create(input: AuditEventInput & { eventId: string }): AuditEvent {
    return new AuditEvent({ ...input, details: { ...(input?.details ?? {}) } } as AuditEventProps);
  }
  static restore(props: AuditEventProps): AuditEvent { return new AuditEvent(props); }

  get eventId() { return this.#p.eventId; }
  get action() { return this.#p.action; }
  get outcome() { return this.#p.outcome; }
  get occurredAt() { return new Date(this.#p.occurredAt); }
  toProps(): AuditEventProps { return { ...this.#p, occurredAt: new Date(this.#p.occurredAt), details: { ...this.#p.details } }; }
}
