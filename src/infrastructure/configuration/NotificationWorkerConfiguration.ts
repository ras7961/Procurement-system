/**
 * Settings of the notification worker (Stage 7). Kept SEPARATE from the application's configuration and from the award reconciliation
 * worker's: a mistake here must stop only this worker from starting. Problems are reported by variable name only; values are never echoed.
 *
 *   NOTIFICATION_WORKER_ENABLED             "true" or "false". Default false.
 *   NOTIFICATION_WORKER_INTERVAL_SECONDS    seconds between the END of one run and the start of the next. 5..3600, default 15.
 *   NOTIFICATION_WORKER_BATCH_SIZE          most events handled per run. 1..500, default 100.
 *   NOTIFICATION_WORKER_LEASE_SECONDS       how long a claimed event stays locked before another worker may recover it. 30..3600, default 120.
 *   NOTIFICATION_WORKER_MAX_ATTEMPTS        attempts before an event is marked Failed. 1..20, default 5.
 *   NOTIFICATION_MILESTONE_UPCOMING_DAYS    a milestone due within this many days is "upcoming". 1..60, default 7.
 *   NOTIFICATION_READ_RETENTION_DAYS        read notifications older than this are deleted. 7..3650, default 90.
 * Processed events are kept 60 days and overdue reminders look back 30 days (fixed, see the README): the retention must exceed the look-back.
 */
export interface NotificationWorkerSettings {
  readonly enabled: boolean;
  readonly intervalSeconds: number;
  readonly batchSize: number;
  readonly leaseSeconds: number;
  readonly maxAttempts: number;
  readonly upcomingDays: number;
  readonly readRetentionDays: number;
}
export type NotificationWorkerSettingsResult = { ok: true; settings: NotificationWorkerSettings } | { ok: false; problems: string[] };

const RANGES = {
  NOTIFICATION_WORKER_INTERVAL_SECONDS: [5, 3600, 15],
  NOTIFICATION_WORKER_BATCH_SIZE: [1, 500, 100],
  NOTIFICATION_WORKER_LEASE_SECONDS: [30, 3600, 120],
  NOTIFICATION_WORKER_MAX_ATTEMPTS: [1, 20, 5],
  NOTIFICATION_MILESTONE_UPCOMING_DAYS: [1, 60, 7],
  NOTIFICATION_READ_RETENTION_DAYS: [7, 3650, 90],
} as const;

function whole(raw: string | undefined, name: keyof typeof RANGES, problems: string[]): number {
  const [min, max, fallback] = RANGES[name];
  const text = raw?.trim() ?? "";
  if (text === "") return fallback;
  const value = /^\d{1,6}$/.test(text) ? Number(text) : NaN;
  if (!(value >= min && value <= max)) {
    problems.push(`${name} must be a whole number from ${min} to ${max}`);
    return fallback;
  }
  return value;
}

export function parseNotificationWorkerSettings(source: Readonly<Record<string, string | undefined>> = process.env): NotificationWorkerSettingsResult {
  const problems: string[] = [];
  const flag = source.NOTIFICATION_WORKER_ENABLED?.trim().toLowerCase() ?? "";
  let enabled = false;
  if (flag === "true") enabled = true;
  else if (flag !== "" && flag !== "false") problems.push('NOTIFICATION_WORKER_ENABLED must be "true" or "false"');
  const settings = {
    enabled,
    intervalSeconds: whole(source.NOTIFICATION_WORKER_INTERVAL_SECONDS, "NOTIFICATION_WORKER_INTERVAL_SECONDS", problems),
    batchSize: whole(source.NOTIFICATION_WORKER_BATCH_SIZE, "NOTIFICATION_WORKER_BATCH_SIZE", problems),
    leaseSeconds: whole(source.NOTIFICATION_WORKER_LEASE_SECONDS, "NOTIFICATION_WORKER_LEASE_SECONDS", problems),
    maxAttempts: whole(source.NOTIFICATION_WORKER_MAX_ATTEMPTS, "NOTIFICATION_WORKER_MAX_ATTEMPTS", problems),
    upcomingDays: whole(source.NOTIFICATION_MILESTONE_UPCOMING_DAYS, "NOTIFICATION_MILESTONE_UPCOMING_DAYS", problems),
    readRetentionDays: whole(source.NOTIFICATION_READ_RETENTION_DAYS, "NOTIFICATION_READ_RETENTION_DAYS", problems),
  };
  return problems.length > 0 ? { ok: false, problems } : { ok: true, settings };
}
