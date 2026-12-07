import { AuditEvent, type AuditEventProps } from "@/entities/AuditEvent";
import { DatabaseOperationException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { AuditRepositoryInterface, AuditSearchQuery } from "@/interfaces/repositories/AuditRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const AUDIT_EVENTS_COLLECTION = "audit_events";

type Doc = Omit<AuditEventProps, "eventId"> & { _id: string };
type StringKeyed = Record<string, unknown>;
const toDoc = (e: AuditEvent): Doc => { const { eventId, ...rest } = e.toProps(); return { _id: eventId, ...rest }; };
function fromDoc(d: Doc): AuditEvent {
  try { const { _id, ...rest } = d; return AuditEvent.restore({ eventId: _id, ...rest }); }
  catch (error) { throw new DatabaseOperationException({ cause: error, details: { reason: "stored audit event is invalid" } }); }
}

/** MongoDB implementation of AuditRepositoryInterface. Insert and read only: no method updates or deletes an audit document. */
export class MongoAuditRepository implements AuditRepositoryInterface {
  readonly #db: CollectionRunner<StringKeyed>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<StringKeyed>(connection, options.collectionName ?? AUDIT_EVENTS_COLLECTION, [
      { key: { occurredAt: -1 }, name: "occurredAt_desc" },
      { key: { actorUserId: 1, occurredAt: -1 }, name: "actor_occurredAt" },
      { key: { action: 1, occurredAt: -1 }, name: "action_occurredAt" },
      { key: { entityType: 1, entityId: 1, occurredAt: -1 }, name: "entity_occurredAt" },
    ]);
  }

  append(event: AuditEvent) {
    return this.#db.run(async (c) => { await c.insertOne(toDoc(event) as never); });
  }

  search(query: AuditSearchQuery) {
    const limit = Math.min(Math.max(Math.trunc(query.limit), 1), 100);
    const skip = Math.max(Math.trunc(query.skip), 0);
    const filter: StringKeyed = {};
    if (query.actorUserId !== undefined) filter.actorUserId = query.actorUserId;
    if (query.action !== undefined) filter.action = query.action;
    if (query.entityType !== undefined) filter.entityType = query.entityType;
    if (query.entityId !== undefined) filter.entityId = query.entityId;
    if (query.outcome !== undefined) filter.outcome = query.outcome;
    if (query.from !== undefined || query.to !== undefined) filter.occurredAt = { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lte: query.to } : {}) };
    return this.#db.run(async (c) => {
      const [docs, total] = await Promise.all([
        c.find(filter as never).sort({ occurredAt: -1, _id: -1 }).skip(skip).limit(limit).toArray(),
        c.countDocuments(filter as never),
      ]);
      return { items: docs.map((d) => fromDoc(d as unknown as Doc)), total };
    });
  }
}
