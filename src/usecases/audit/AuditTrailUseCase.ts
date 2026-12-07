import type { AuditEventProps, AuditOutcome } from "@/entities/AuditEvent";
import type { AuditRepositoryInterface } from "@/interfaces/repositories/AuditRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

export const MAX_AUDIT_PAGE_SIZE = 100;
export const DEFAULT_AUDIT_PAGE_SIZE = 25;

export interface ListAuditEventsInput {
  actingUserId: string;
  actorUserId?: string; action?: string; entityType?: string; entityId?: string; outcome?: AuditOutcome; from?: Date; to?: Date;
  limit?: number; skip?: number;
}
export interface AuditEventDto extends Omit<AuditEventProps, "occurredAt"> { occurredAt: string }
export interface AuditEventPageDto { events: AuditEventDto[]; total: number; limit: number; skip: number }

/** Stage 13: the Administrator's read-only view of the audit trail. Needs "user:manage", read from the STORED role on every call. */
export class AuditTrailUseCase {
  constructor(private readonly authorization: AuthorizeUseCase, private readonly audit: AuditRepositoryInterface) {}

  async list(input: ListAuditEventsInput): Promise<AuditEventPageDto> {
    await this.authorization.execute({ userId: input?.actingUserId, permission: "user:manage" });
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_AUDIT_PAGE_SIZE), 1), MAX_AUDIT_PAGE_SIZE);
    const skip = Math.max(Math.trunc(input.skip ?? 0), 0);
    const { actingUserId: _actor, limit: _l, skip: _s, ...filters } = input;
    void _actor; void _l; void _s;
    const page = await this.audit.search({ ...filters, limit, skip });
    return { events: page.items.map((e) => { const p = e.toProps(); return { ...p, occurredAt: p.occurredAt.toISOString() }; }), total: page.total, limit, skip };
  }
}
