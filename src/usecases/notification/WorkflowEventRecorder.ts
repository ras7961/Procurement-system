import { WorkflowEvent, type WorkflowEventInput } from "@/entities/WorkflowEvent";
import { AppError } from "@/entities/exceptions";
import type { WorkflowEventRepositoryInterface } from "@/interfaces/repositories/WorkflowEventRepositoryInterface";
import type { WorkflowEventRecorderInterface, WorkflowEventRecordResult } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { generateId } from "@/shared/utilities/uuid";

export interface RecorderLogger { logWarning(message: string, context?: Record<string, unknown>): void; }

/**
 * Stage 7: records workflow events into the durable outbox. Called by use cases AFTER their own write committed.
 *
 * It NEVER throws. An invalid event (a programming error) or an outbox that stays unavailable after a small bounded number of retries is logged
 * (event type, key and error code only) and reported as "failed"; the business operation that called it is unaffected. Recording twice is a
 * harmless "duplicate" (the key is unique).
 *
 * HONEST LIMIT: there is no multi-document transaction on a standalone MongoDB, and even on a replica set the business writes do not share a
 * transaction with the outbox insert. If the process dies, or the outbox stays down, between the business commit and this insert, that one
 * event is lost (no notification). The business data is always correct; only the informational notification is missing. See the README.
 */
export class WorkflowEventRecorder implements WorkflowEventRecorderInterface {
  constructor(
    private readonly events: WorkflowEventRepositoryInterface,
    private readonly logger: RecorderLogger,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    private readonly retries = 2,
  ) {}

  async record(input: WorkflowEventInput): Promise<WorkflowEventRecordResult> {
    let event: WorkflowEvent;
    try {
      event = WorkflowEvent.create({ ...input, eventId: this.newId(), now: this.now() });
    } catch (error) {
      this.#warn("Workflow event rejected as invalid.", input?.type, error);
      return "failed";
    }
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      try {
        const stored = await this.events.record(event);
        return stored.created ? "recorded" : "duplicate";
      } catch (error) {
        if (attempt === this.retries) this.#warn("Workflow event could not be recorded; no notification will be created for it.", event.type, error, event.eventKey);
      }
    }
    return "failed";
  }

  #warn(message: string, type: unknown, error: unknown, eventKey?: string): void {
    try {
      this.logger.logWarning(message, { type: typeof type === "string" ? type : undefined, eventKey, code: error instanceof AppError ? error.code : "UNEXPECTED_ERROR" });
    } catch { /* logging must not throw into a business operation */ }
  }
}
