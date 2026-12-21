import { InvalidWorkflowEventException } from "./exceptions";

/**
 * WorkflowEvent (Stage 7): a structured, durable record that something ALREADY HAPPENED in a procurement workflow. It is an OUTBOX entry:
 * the trusted backend records it right after the underlying change committed, and a separate worker later turns it into in-app notifications.
 *
 * It carries identifiers only (never scores, prices, bid content, justification text or any free text), so it cannot leak anything. It changes
 * nothing in the procurement: it is not an instruction, not a decision and not an authorization.
 *
 * IDEMPOTENCY: `eventKey` is deterministic (the event type plus the id of the thing that happened, plus a version where the same thing can
 * happen again) and UNIQUE. Recording the same event twice (a retry, a repeated request, a catch-up scan) stores it once.
 *
 * PROCESSING STATE (owned by the notification worker): Pending -> Processing (claimed under a lease) -> Processed, or back to Pending with a
 * later `nextAttemptAt` after a recoverable failure, or Failed (unrecoverable, or out of attempts; kept for an operator).
 */
export const WORKFLOW_EVENT_TYPES = [
  "tender.published", "tender.closed", "tender.cancelled",
  "bid.submitted", "bid.withdrawn",
  "evaluation.report.completed", "evaluation.report.replaced",
  "award.pending_approval", "award.approved", "award.not_selected", "award.rejected", "award.returned",
  "reevaluation.initiated",
  "contract.created", "contract.activated", "contract.suspended", "contract.resumed", "contract.completed", "contract.terminated",
  "milestone.upcoming", "milestone.overdue",
  // Stage 10.3A: Evaluation Committee workflow. "Report submitted" is the existing evaluation.report.completed.
  "committee.assigned", "committee.assignment_changed", "committee.assignment_removed", "committee.deadline_approaching",
  "committee.collective_ready",
  // Stage 16: the account owner is told about password changes; a daily task briefing replaces the per-sign-in notification.
  "account.daily_summary", "account.password_changed",
] as const;
export type WorkflowEventType = (typeof WORKFLOW_EVENT_TYPES)[number];

/**
 * Event types that are no longer recorded but may still exist in stored notifications and in the outbox from earlier releases.
 * They stay readable/processable so retired history never breaks the notification list or blocks the queue.
 */
export const RETIRED_WORKFLOW_EVENT_TYPES = ["account.login"] as const;
export type RetiredWorkflowEventType = (typeof RETIRED_WORKFLOW_EVENT_TYPES)[number];
export type StoredWorkflowEventType = WorkflowEventType | RetiredWorkflowEventType;
export const STORED_WORKFLOW_EVENT_TYPES = [...WORKFLOW_EVENT_TYPES, ...RETIRED_WORKFLOW_EVENT_TYPES] as const;

export const WORKFLOW_ENTITY_TYPES = ["tender", "bid", "evaluation_report", "award", "reevaluation", "contract", "milestone", "committee_assignment", "tender_evaluation", "user"] as const;
export type WorkflowEntityType = (typeof WORKFLOW_ENTITY_TYPES)[number];

export const WORKFLOW_EVENT_STATUSES = ["Pending", "Processing", "Processed", "Failed"] as const;
export type WorkflowEventStatus = (typeof WORKFLOW_EVENT_STATUSES)[number];

/** The ids an event may reference. Recipients are resolved from STORED records using these, never from the event itself. */
export const WORKFLOW_REFERENCE_KEYS = ["tenderId", "bidId", "awardId", "reportId", "reevaluationId", "contractId", "milestoneId", "decisionId", "assignmentId"] as const;
export type WorkflowReferenceKey = (typeof WORKFLOW_REFERENCE_KEYS)[number];
export type WorkflowReferences = Partial<Record<WorkflowReferenceKey, string>>;

const ID = /^[^\s]{1,200}$/;
const KEY = /^[A-Za-z0-9._:\-]{1,300}$/;

/** What a use case supplies to record an event. */
export interface WorkflowEventInput {
  type: StoredWorkflowEventType;
  entityType: WorkflowEntityType;
  entityId: string;
  references?: WorkflowReferences;
  /** The authenticated user who caused it, or null when the system did (a schedule). */
  actorUserId: string | null;
  occurredAt: Date;
  /** Distinguishes repeats of the same kind of event on the same entity (a contract version, a due date). Optional. */
  discriminator?: string;
}

export interface WorkflowEventProps {
  eventId: string;
  eventKey: string;
  type: StoredWorkflowEventType;
  entityType: WorkflowEntityType;
  entityId: string;
  references: WorkflowReferences;
  actorUserId: string | null;
  occurredAt: Date;
  createdAt: Date;
  status: WorkflowEventStatus;
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  lastErrorCode: string | null;
  processedAt: Date | null;
  version: number;
}

/** The deterministic idempotency key of an event. */
export function buildEventKey(input: Pick<WorkflowEventInput, "type" | "entityId" | "discriminator">): string {
  return `${input.type}:${input.entityId}${input.discriminator ? `:${input.discriminator}` : ""}`;
}

export class WorkflowEvent {
  readonly #p: WorkflowEventProps;
  private constructor(props: WorkflowEventProps) {
    const issues: string[] = [];
    if (typeof props?.eventId !== "string" || !ID.test(props.eventId)) issues.push("eventId is required");
    if (typeof props?.eventKey !== "string" || !KEY.test(props.eventKey)) issues.push("eventKey is invalid");
    if (!(STORED_WORKFLOW_EVENT_TYPES as readonly unknown[]).includes(props?.type)) issues.push("type is not a known event type");
    if (!(WORKFLOW_ENTITY_TYPES as readonly unknown[]).includes(props?.entityType)) issues.push("entityType is not a known entity type");
    if (typeof props?.entityId !== "string" || !ID.test(props.entityId)) issues.push("entityId is required");
    if (props?.actorUserId !== null && (typeof props?.actorUserId !== "string" || !ID.test(props.actorUserId))) issues.push("actorUserId must be a user id or null");
    for (const field of ["occurredAt", "createdAt", "nextAttemptAt"] as const) if (!(props?.[field] instanceof Date) || Number.isNaN(props[field].getTime())) issues.push(`${field} is invalid`);
    if (!(WORKFLOW_EVENT_STATUSES as readonly unknown[]).includes(props?.status)) issues.push("status is invalid");
    if (!Number.isInteger(props?.attempts) || props.attempts < 0) issues.push("attempts is invalid");
    const references = props?.references;
    if (references === null || typeof references !== "object" || Array.isArray(references)) issues.push("references must be an object");
    else {
      for (const [key, value] of Object.entries(references)) {
        if (!(WORKFLOW_REFERENCE_KEYS as readonly string[]).includes(key)) issues.push(`reference ${key} is not allowed`);
        else if (typeof value !== "string" || !ID.test(value)) issues.push(`reference ${key} is invalid`);
      }
    }
    if (issues.length > 0) throw new InvalidWorkflowEventException(issues);
    this.#p = { ...props, references: { ...props.references }, occurredAt: new Date(props.occurredAt), createdAt: new Date(props.createdAt), nextAttemptAt: new Date(props.nextAttemptAt), lockedUntil: props.lockedUntil ? new Date(props.lockedUntil) : null, processedAt: props.processedAt ? new Date(props.processedAt) : null };
  }

  /** A new Pending event, validated. */
  static create(input: WorkflowEventInput & { eventId: string; now: Date }): WorkflowEvent {
    const key = buildEventKey(input ?? ({} as WorkflowEventInput));
    return new WorkflowEvent({
      eventId: input?.eventId, eventKey: key, type: input?.type, entityType: input?.entityType, entityId: input?.entityId, references: { ...(input?.references ?? {}) },
      actorUserId: input?.actorUserId ?? null, occurredAt: input?.occurredAt, createdAt: input?.now, status: "Pending", attempts: 0, nextAttemptAt: input?.now,
      lockedUntil: null, lastErrorCode: null, processedAt: null, version: 1,
    });
  }
  static restore(props: WorkflowEventProps): WorkflowEvent {
    return new WorkflowEvent(props);
  }

  get eventId() { return this.#p.eventId; }
  get eventKey() { return this.#p.eventKey; }
  get type() { return this.#p.type; }
  get entityType() { return this.#p.entityType; }
  get entityId() { return this.#p.entityId; }
  get references(): WorkflowReferences { return { ...this.#p.references }; }
  get actorUserId() { return this.#p.actorUserId; }
  get occurredAt() { return new Date(this.#p.occurredAt); }
  get status() { return this.#p.status; }
  get attempts() { return this.#p.attempts; }
  get version() { return this.#p.version; }
  toProps(): WorkflowEventProps {
    return { ...this.#p, references: { ...this.#p.references }, occurredAt: new Date(this.#p.occurredAt), createdAt: new Date(this.#p.createdAt), nextAttemptAt: new Date(this.#p.nextAttemptAt), lockedUntil: this.#p.lockedUntil ? new Date(this.#p.lockedUntil) : null, processedAt: this.#p.processedAt ? new Date(this.#p.processedAt) : null };
  }
}
