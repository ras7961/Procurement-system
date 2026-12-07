import { WorkflowEvent } from "@/entities/WorkflowEvent";
import type { WorkflowEventCounts, WorkflowEventRepositoryInterface } from "@/interfaces/repositories/WorkflowEventRepositoryInterface";

/** In-memory stand-in (NOT MongoDB) with the same conditional-version semantics as the real repository. */
export class InMemoryWorkflowEventRepository implements WorkflowEventRepositoryInterface {
  readonly events = new Map<string, WorkflowEvent>();
  /** When set, record() fails with this error (a stand-in for the outbox being unavailable). */
  failRecordWith: Error | null = null;
  async record(event: WorkflowEvent) {
    if (this.failRecordWith) throw this.failRecordWith;
    const existing = [...this.events.values()].find((e) => e.eventKey === event.eventKey);
    if (existing) return { event: existing, created: false };
    this.events.set(event.eventId, event);
    return { event, created: true };
  }
  async findByKey(eventKey: string) { return [...this.events.values()].find((e) => e.eventKey === eventKey) ?? null; }
  async findClaimable(now: Date, limit: number) {
    return [...this.events.values()].filter((e) => { const p = e.toProps(); return (p.status === "Pending" && p.nextAttemptAt <= now) || (p.status === "Processing" && p.lockedUntil !== null && p.lockedUntil < now); })
      .sort((a, b) => a.toProps().createdAt.getTime() - b.toProps().createdAt.getTime() || a.eventId.localeCompare(b.eventId)).slice(0, limit);
  }
  #change(event: WorkflowEvent, changes: Partial<ReturnType<WorkflowEvent["toProps"]>>, from: string[]) {
    const current = this.events.get(event.eventId);
    if (!current || current.version !== event.version || !from.includes(current.status)) return null;
    const next = WorkflowEvent.restore({ ...current.toProps(), ...changes });
    this.events.set(event.eventId, next);
    return next;
  }
  async claim(event: WorkflowEvent, now: Date, leaseMs: number) {
    return this.#change(event, { status: "Processing", lockedUntil: new Date(now.getTime() + leaseMs), attempts: event.attempts + 1, version: event.version + 1 }, ["Pending", "Processing"]);
  }
  async markProcessed(event: WorkflowEvent, now: Date) { return this.#change(event, { status: "Processed", lockedUntil: null, processedAt: now, lastErrorCode: null, version: event.version + 1 }, ["Processing"]) !== null; }
  async markRetry(event: WorkflowEvent, nextAttemptAt: Date, errorCode: string) { return this.#change(event, { status: "Pending", lockedUntil: null, nextAttemptAt, lastErrorCode: errorCode, version: event.version + 1 }, ["Processing"]) !== null; }
  async markFailed(event: WorkflowEvent, errorCode: string, now: Date) { return this.#change(event, { status: "Failed", lockedUntil: null, processedAt: now, lastErrorCode: errorCode, version: event.version + 1 }, ["Processing"]) !== null; }
  async countByStatus(): Promise<WorkflowEventCounts> {
    const out: WorkflowEventCounts = { Pending: 0, Processing: 0, Processed: 0, Failed: 0 };
    for (const e of this.events.values()) out[e.status] += 1;
    return out;
  }
  async deleteProcessedBefore(before: Date, limit: number) {
    const old = [...this.events.values()].filter((e) => e.status === "Processed" && (e.toProps().processedAt as Date) < before).slice(0, limit);
    for (const e of old) this.events.delete(e.eventId);
    return old.length;
  }
  all(): WorkflowEvent[] { return [...this.events.values()]; }
}
