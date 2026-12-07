/**
 * Port for the notification worker (Stage 7). The worker (infrastructure) depends only on this; the use case behind it lives in
 * `usecases/notification`. A run turns recorded workflow events into in-app notifications. It never changes a tender, bid, evaluation,
 * award, decision or contract.
 */
export interface NotificationRunSummary {
  runId: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  skipped: boolean;
  skipReason?: "overlap" | "stopping";
  stoppedEarly: boolean;
  /** Events examined (claimable at the start of the run). */
  inspected: number;
  /** Events this run claimed and finished (Processed). */
  processed: number;
  notificationsCreated: number;
  /** Events another worker claimed first, or whose claim was lost: nothing to do here. */
  lostClaims: number;
  /** Recoverable failures put back to Pending with a later retry time. */
  retried: number;
  /** Unrecoverable (or out of attempts): marked Failed for an operator. */
  failed: number;
  /** Milestone reminder events recorded by this run's scan. */
  remindersRecorded: number;
  /** Retention: old Processed events / read notifications deleted. */
  eventsPurged: number;
  notificationsPurged: number;
  /** Outbox state at the end of the run. */
  outbox: { Pending: number; Processing: number; Processed: number; Failed: number };
  /** At most 50 entries: event id, type and a code only. */
  failures: Array<{ eventId: string; type: string; recoverable: boolean; code: string }>;
}

export interface NotificationRunnerInterface {
  run(options?: { limit?: number; shouldContinue?: () => boolean }): Promise<NotificationRunSummary>;
}
