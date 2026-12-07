import type { AuditEvent, AuditOutcome } from "@/entities/AuditEvent";

export interface AuditSearchQuery {
  actorUserId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  outcome?: AuditOutcome;
  from?: Date;
  to?: Date;
  /** 1..100 */
  limit: number;
  skip: number;
}
export interface AuditPage { items: AuditEvent[]; total: number }

/**
 * Stage 13. APPEND-ONLY by design: there is no update and no delete, so the trail cannot be edited through the application.
 * Results are newest first.
 */
export interface AuditRepositoryInterface {
  append(event: AuditEvent): Promise<void>;
  search(query: AuditSearchQuery): Promise<AuditPage>;
}
