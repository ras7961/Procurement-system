import type { AuditEvent } from "@/entities/AuditEvent";
import type { AuditPage, AuditRepositoryInterface, AuditSearchQuery } from "@/interfaces/repositories/AuditRepositoryInterface";

/** In-memory stand-in (NOT MongoDB) for the append-only audit repository. */
export class InMemoryAuditRepository implements AuditRepositoryInterface {
  readonly events: AuditEvent[] = [];
  /** When set, append() fails with this error. */
  failAppendWith: Error | null = null;
  async append(event: AuditEvent) { if (this.failAppendWith) throw this.failAppendWith; this.events.push(event); }
  async search(q: AuditSearchQuery): Promise<AuditPage> {
    const all = this.events.map((e) => ({ e, p: e.toProps() }))
      .filter(({ p }) => (q.actorUserId === undefined || p.actorUserId === q.actorUserId) && (q.action === undefined || p.action === q.action)
        && (q.entityType === undefined || p.entityType === q.entityType) && (q.entityId === undefined || p.entityId === q.entityId)
        && (q.outcome === undefined || p.outcome === q.outcome) && (q.from === undefined || p.occurredAt >= q.from) && (q.to === undefined || p.occurredAt <= q.to))
      .sort((a, b) => b.p.occurredAt.getTime() - a.p.occurredAt.getTime() || b.p.eventId.localeCompare(a.p.eventId));
    return { items: all.slice(q.skip, q.skip + q.limit).map((x) => x.e), total: all.length };
  }
}
