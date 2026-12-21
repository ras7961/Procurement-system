import { InvalidNotificationException } from "./exceptions";
import { STORED_WORKFLOW_EVENT_TYPES, WORKFLOW_ENTITY_TYPES, type StoredWorkflowEventType, type WorkflowEntityType } from "./WorkflowEvent";

/**
 * Notification (Stage 7): an in-app, INFORMATIONAL message for ONE user, created by the notification worker from a workflow event.
 *
 * It grants nothing: reading the related record still goes through that record's own authorization. It is short and generic by design (a
 * title and one sentence): never a score, price, bid content, justification text or supplier name. The only mutable part is `readAt`
 * (set once; reading again changes nothing).
 *
 * `eventId` + `recipientUserId` is UNIQUE, so processing an event twice (a retry, two workers) can never notify a user twice.
 */
const ID = /^[^\s]{1,200}$/;

export interface NotificationProps {
  notificationId: string;
  recipientUserId: string;
  eventId: string;
  type: StoredWorkflowEventType;
  relatedEntityType: WorkflowEntityType;
  relatedEntityId: string;
  title: string;
  message: string;
  createdAt: Date;
  readAt: Date | null;
}

export class Notification {
  readonly #p: NotificationProps;
  private constructor(props: NotificationProps) {
    const issues: string[] = [];
    for (const field of ["notificationId", "recipientUserId", "eventId", "relatedEntityId"] as const) if (typeof props?.[field] !== "string" || !ID.test(props[field])) issues.push(`${field} is required`);
    if (!(STORED_WORKFLOW_EVENT_TYPES as readonly unknown[]).includes(props?.type)) issues.push("type is invalid");
    if (!(WORKFLOW_ENTITY_TYPES as readonly unknown[]).includes(props?.relatedEntityType)) issues.push("relatedEntityType is invalid");
    if (typeof props?.title !== "string" || props.title.trim() === "" || props.title.length > 120) issues.push("title must be 1 to 120 characters");
    if (typeof props?.message !== "string" || props.message.trim() === "" || props.message.length > 300) issues.push("message must be 1 to 300 characters");
    if (!(props?.createdAt instanceof Date) || Number.isNaN(props.createdAt.getTime())) issues.push("createdAt is invalid");
    if (props?.readAt !== null && (!(props?.readAt instanceof Date) || Number.isNaN(props.readAt.getTime()))) issues.push("readAt is invalid");
    if (issues.length > 0) throw new InvalidNotificationException(issues);
    this.#p = { ...props, createdAt: new Date(props.createdAt), readAt: props.readAt ? new Date(props.readAt) : null };
  }
  static create(input: Omit<NotificationProps, "readAt" | "createdAt"> & { now: Date }): Notification {
    const { now, ...rest } = input ?? ({} as typeof input);
    return new Notification({ ...rest, createdAt: now, readAt: null });
  }
  static restore(props: NotificationProps): Notification {
    return new Notification(props);
  }
  get notificationId() { return this.#p.notificationId; }
  get recipientUserId() { return this.#p.recipientUserId; }
  get eventId() { return this.#p.eventId; }
  get type() { return this.#p.type; }
  get isRead(): boolean { return this.#p.readAt !== null; }
  get createdAt() { return new Date(this.#p.createdAt); }
  toProps(): NotificationProps { return { ...this.#p, createdAt: new Date(this.#p.createdAt), readAt: this.#p.readAt ? new Date(this.#p.readAt) : null }; }
  /** What the API returns: no recipient id (the caller is the recipient) and no event id. */
  toJSON() {
    return {
      notificationId: this.#p.notificationId, type: this.#p.type, relatedEntityType: this.#p.relatedEntityType, relatedEntityId: this.#p.relatedEntityId,
      title: this.#p.title, message: this.#p.message, createdAt: this.#p.createdAt.toISOString(), read: this.#p.readAt !== null, readAt: this.#p.readAt ? this.#p.readAt.toISOString() : null,
    };
  }
}
