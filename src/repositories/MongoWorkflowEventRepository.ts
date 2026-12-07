import { WorkflowEvent, type WorkflowEventProps } from "@/entities/WorkflowEvent";
import { DatabaseOperationException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { WorkflowEventCounts, WorkflowEventRepositoryInterface } from "@/interfaces/repositories/WorkflowEventRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const WORKFLOW_EVENTS_COLLECTION = "workflow_events";
export const WORKFLOW_EVENT_KEY_INDEX = "eventKey_unique";
export const WORKFLOW_EVENT_QUEUE_INDEX = "status_nextAttemptAt";
export const WORKFLOW_EVENT_LEASE_INDEX = "status_lockedUntil";

type Doc = Omit<WorkflowEventProps, "eventId"> & { _id: string };
type StringKeyed = Record<string, unknown>;
const toDoc = (e: WorkflowEvent): Doc => { const { eventId, ...rest } = e.toProps(); return { _id: eventId, ...rest }; };
function fromDoc(d: Doc): WorkflowEvent {
  try {
    const { _id, ...rest } = d;
    return WorkflowEvent.restore({ eventId: _id, ...rest });
  } catch (error) {
    throw new DatabaseOperationException({ cause: error, details: { reason: "stored workflow event is invalid" } });
  }
}
const after = (d: Date) => new Date(d.getTime() + 1); // "at or before d" as a strict $lt

/**
 * MongoDB implementation of WorkflowEventRepositoryInterface (the Stage 7 outbox).
 * Unique index on `eventKey` makes recording idempotent. Every state change is a findOneAndUpdate conditional on `_id` + `version`
 * (and on the expected status), so it is atomic on a single document: that is all this repository needs, which is why it works the same on
 * a standalone server and on a replica set.
 */
export class MongoWorkflowEventRepository implements WorkflowEventRepositoryInterface {
  readonly #db: CollectionRunner<StringKeyed>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<StringKeyed>(connection, options.collectionName ?? WORKFLOW_EVENTS_COLLECTION, [
      { key: { eventKey: 1 }, name: WORKFLOW_EVENT_KEY_INDEX, unique: true },
      { key: { status: 1, nextAttemptAt: 1 }, name: WORKFLOW_EVENT_QUEUE_INDEX },
      { key: { status: 1, lockedUntil: 1 }, name: WORKFLOW_EVENT_LEASE_INDEX },
    ]);
  }

  record(event: WorkflowEvent) {
    return this.#db.run(async (c) => {
      try {
        await c.insertOne(toDoc(event) as never);
        return { event, created: true };
      } catch (error) {
        if (!isDuplicateKeyOn(error, "eventKey", WORKFLOW_EVENT_KEY_INDEX)) throw error;
        const existing = await c.findOne({ eventKey: event.eventKey } as never);
        if (existing === null) throw error;
        return { event: fromDoc(existing as unknown as Doc), created: false };
      }
    });
  }

  findByKey(eventKey: string) {
    return this.#db.run(async (c) => { const d = await c.findOne({ eventKey } as never); return d ? fromDoc(d as unknown as Doc) : null; });
  }

  findClaimable(now: Date, limit: number) {
    const n = Math.min(Math.max(Math.trunc(limit), 1), 500);
    return this.#db.run(async (c) => {
      const docs = await c.find({ $or: [{ status: "Pending", nextAttemptAt: { $lt: after(now) } }, { status: "Processing", lockedUntil: { $lt: now } }] } as never).sort({ createdAt: 1, _id: 1 }).limit(n).toArray();
      return docs.map((d) => fromDoc(d as unknown as Doc));
    });
  }

  claim(event: WorkflowEvent, now: Date, leaseMs: number) {
    return this.#change(event, { status: "Processing", lockedUntil: new Date(now.getTime() + leaseMs), attempts: event.attempts + 1, version: event.version + 1 }, ["Pending", "Processing"]);
  }
  async markProcessed(event: WorkflowEvent, now: Date) {
    return (await this.#change(event, { status: "Processed", lockedUntil: null, processedAt: now, lastErrorCode: null, version: event.version + 1 }, ["Processing"])) !== null;
  }
  async markRetry(event: WorkflowEvent, nextAttemptAt: Date, errorCode: string) {
    return (await this.#change(event, { status: "Pending", lockedUntil: null, nextAttemptAt, lastErrorCode: errorCode.slice(0, 80), version: event.version + 1 }, ["Processing"])) !== null;
  }
  async markFailed(event: WorkflowEvent, errorCode: string, now: Date) {
    return (await this.#change(event, { status: "Failed", lockedUntil: null, processedAt: now, lastErrorCode: errorCode.slice(0, 80), version: event.version + 1 }, ["Processing"])) !== null;
  }

  #change(event: WorkflowEvent, changes: Record<string, unknown>, from: string[]) {
    return this.#db.run(async (c) => {
      const updated = await c.findOneAndUpdate({ _id: event.eventId, version: event.version, status: { $in: from } } as never, { $set: changes } as never, { returnDocument: "after" });
      return updated ? fromDoc(updated as unknown as Doc) : null;
    });
  }

  countByStatus(): Promise<WorkflowEventCounts> {
    return this.#db.run(async (c) => {
      const out: WorkflowEventCounts = { Pending: 0, Processing: 0, Processed: 0, Failed: 0 };
      for (const status of Object.keys(out) as Array<keyof WorkflowEventCounts>) out[status] = await c.countDocuments({ status } as never);
      return out;
    });
  }

  deleteProcessedBefore(before: Date, limit: number) {
    const n = Math.min(Math.max(Math.trunc(limit), 1), 1000);
    return this.#db.run(async (c) => {
      const old = await c.find({ status: "Processed", processedAt: { $lt: before } } as never).sort({ processedAt: 1, _id: 1 }).limit(n).toArray();
      if (old.length === 0) return 0;
      return (await c.deleteMany({ _id: { $in: old.map((d) => d._id) }, status: "Processed" } as never)).deletedCount;
    });
  }
}
