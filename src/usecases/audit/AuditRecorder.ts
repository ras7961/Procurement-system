import { AuditEvent, type AuditEventInput } from "@/entities/AuditEvent";
import { AppError } from "@/entities/exceptions";
import type { AuditRepositoryInterface } from "@/interfaces/repositories/AuditRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";

export interface AuditLogger { logWarning(message: string, context?: Record<string, unknown>): void }
export type AuditRecordResult = "recorded" | "failed";

/**
 * Stage 13: writes audit events. It NEVER throws: an invalid event (a programming error) or an audit store that stays unavailable after a
 * small number of retries is logged (action and error code only) and reported as "failed"; the request that caused it is not affected.
 *
 * HONEST LIMIT: the audit write is not in the same transaction as the business change. If the process dies between the two, that one
 * event is missing from the trail. The business data is always correct. This is the same trade-off as the workflow-event outbox.
 */
export class AuditRecorder {
  constructor(
    private readonly events: AuditRepositoryInterface,
    private readonly logger: AuditLogger,
    private readonly newId: () => string = generateId,
    private readonly retries = 1,
  ) {}

  async record(input: AuditEventInput): Promise<AuditRecordResult> {
    let event: AuditEvent;
    try { event = AuditEvent.create({ ...input, eventId: this.newId() }); }
    catch (error) { this.#warn("Audit event rejected as invalid.", input?.action, error); return "failed"; }
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      try { await this.events.append(event); return "recorded"; }
      catch (error) { if (attempt === this.retries) this.#warn("Audit event could not be recorded.", event.action, error); }
    }
    return "failed";
  }

  #warn(message: string, action: unknown, error: unknown): void {
    try { this.logger.logWarning(message, { action: typeof action === "string" ? action : undefined, code: error instanceof AppError ? error.code : "UNEXPECTED_ERROR" }); }
    catch { /* logging must not throw into a request */ }
  }
}
