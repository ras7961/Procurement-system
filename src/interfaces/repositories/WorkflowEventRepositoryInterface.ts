import type { WorkflowEvent } from "@/entities/WorkflowEvent";

export interface WorkflowEventCounts { Pending: number; Processing: number; Processed: number; Failed: number; }

/**
 * Stage 7 outbox storage. Every state change of an event is CONDITIONAL on the event's `version`, so two workers can never both
 * process one event and a stale worker can never overwrite a newer state. Failures throw an AppError.
 */
export interface WorkflowEventRepositoryInterface {
  /** Stores the event once. A second event with the same `eventKey` is not stored: the existing one is returned with `created: false`. */
  record(event: WorkflowEvent): Promise<{ event: WorkflowEvent; created: boolean }>;
  findByKey(eventKey: string): Promise<WorkflowEvent | null>;
  /** Events ready to be claimed at `now`: Pending and due, or Processing whose lease has expired (a crashed worker). Oldest first. */
  findClaimable(now: Date, limit: number): Promise<WorkflowEvent[]>;
  /** Atomically claims one event for `leaseMs` (version check). Returns the claimed event, or null when another worker got it first. */
  claim(event: WorkflowEvent, now: Date, leaseMs: number): Promise<WorkflowEvent | null>;
  /** Conditional on the claimed version. Returns false when the claim was lost (lease expired and another worker took over). */
  markProcessed(event: WorkflowEvent, now: Date): Promise<boolean>;
  /** Back to Pending, to be tried again at `nextAttemptAt`. */
  markRetry(event: WorkflowEvent, nextAttemptAt: Date, errorCode: string): Promise<boolean>;
  /** Final: unrecoverable or out of attempts. */
  markFailed(event: WorkflowEvent, errorCode: string, now: Date): Promise<boolean>;
  countByStatus(): Promise<WorkflowEventCounts>;
  /** Retention: deletes Processed events processed before `before`. Returns how many were deleted. */
  deleteProcessedBefore(before: Date, limit: number): Promise<number>;
}
