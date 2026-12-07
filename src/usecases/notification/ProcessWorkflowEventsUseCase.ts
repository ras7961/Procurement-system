import { AppError, WorkflowEventUnprocessableException } from "@/entities/exceptions";
import { Notification } from "@/entities/Notification";
import type { WorkflowEntityType, WorkflowEvent } from "@/entities/WorkflowEvent";
import type { NotificationRepositoryInterface } from "@/interfaces/repositories/NotificationRepositoryInterface";
import type { WorkflowEventRepositoryInterface } from "@/interfaces/repositories/WorkflowEventRepositoryInterface";
import type { NotificationRunSummary, NotificationRunnerInterface } from "@/interfaces/services/NotificationRunnerInterface";
import type { WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import type { ContractMilestoneRepositoryInterface, ContractRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import { generateId } from "@/shared/utilities/uuid";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import { NOTIFICATION_TEXT } from "./notificationTemplates";
import type { NotificationRecipientResolver } from "./NotificationRecipientResolver";

export interface NotificationProcessingPolicy {
  /** How long a claim lasts before another worker may take the event over (a crashed worker's events are recovered after this). */
  leaseMs: number;
  maxAttempts: number;
  /** First retry delay; it doubles per attempt up to `maxRetryDelayMs`. */
  retryBaseMs: number;
  maxRetryDelayMs: number;
  /** Milestone reminders: how many days ahead is "upcoming", and how many days back overdue reminders are still raised. */
  upcomingDays: number;
  overdueLookbackDays: number;
  /** Retention. Processed events must be kept LONGER than `overdueLookbackDays`, or a purged reminder could be recorded (and notified) again. */
  processedEventRetentionDays: number;
  readNotificationRetentionDays: number;
}
export const DEFAULT_NOTIFICATION_POLICY: NotificationProcessingPolicy = {
  leaseMs: 120_000, maxAttempts: 5, retryBaseMs: 30_000, maxRetryDelayMs: 3_600_000, upcomingDays: 7, overdueLookbackDays: 30,
  processedEventRetentionDays: 60, readNotificationRetentionDays: 90,
};
const DAY = 86_400_000;

/**
 * The record a notification points at: one every recipient's own authorization can read. Evaluation reports and reevaluations are read
 * through their tender, and a milestone through its contract.
 */
export function relatedRecord(event: WorkflowEvent): { relatedEntityType: WorkflowEntityType; relatedEntityId: string } {
  const refs = event.references;
  if ((event.entityType === "evaluation_report" || event.entityType === "reevaluation") && refs.tenderId) return { relatedEntityType: "tender", relatedEntityId: refs.tenderId };
  if ((event.entityType === "committee_assignment" || event.entityType === "tender_evaluation") && refs.tenderId) return { relatedEntityType: "tender", relatedEntityId: refs.tenderId };
  if (event.entityType === "milestone" && refs.contractId) return { relatedEntityType: "contract", relatedEntityId: refs.contractId };
  return { relatedEntityType: event.entityType, relatedEntityId: event.entityId };
}
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Stage 7: the notification run (implements NotificationRunnerInterface). In order:
 *   1. MILESTONE REMINDERS: record `milestone.upcoming` / `milestone.overdue` events (idempotent by milestone + due date) for milestones in range;
 *   2. PROCESS: claim each due event atomically (version check + lease), resolve recipients from stored records, create notifications
 *      (unique per event + recipient, so a retry never duplicates), then mark the event Processed;
 *   3. RETENTION: delete Processed events and READ notifications older than the configured age.
 *
 * ISOLATION: every event is handled in its own try/catch; one failure never stops the run. FAILURES: a WorkflowEventUnprocessableException
 * (a referenced record is gone) is final (Failed). Anything else is treated as transient and retried with exponential backoff until
 * `maxAttempts`, then Failed. CRASH RECOVERY: a worker that dies holding a claim leaves the event Processing; once its lease expires any
 * worker claims it again, and because notification creation is idempotent the result is the same as if nothing had crashed.
 * CONCURRENCY: several workers may run at once: only one wins each claim (conditional update on the event's version).
 * LOGS/SUMMARY: counts, event ids, types and codes only.
 */
export class ProcessWorkflowEventsUseCase implements NotificationRunnerInterface {
  constructor(
    private readonly events: WorkflowEventRepositoryInterface,
    private readonly notifications: NotificationRepositoryInterface,
    private readonly resolver: NotificationRecipientResolver,
    private readonly recorder: WorkflowEventRecorderInterface,
    private readonly milestones: ContractMilestoneRepositoryInterface,
    private readonly contracts: ContractRepositoryInterface,
    private readonly policy: NotificationProcessingPolicy = DEFAULT_NOTIFICATION_POLICY,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    private readonly assignments?: CommitteeAssignmentRepositoryInterface,
  ) {}

  async run(options: { limit?: number; shouldContinue?: () => boolean } = {}): Promise<NotificationRunSummary> {
    const started = this.now();
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 200), 1), 500);
    const go = options.shouldContinue ?? (() => true);
    const s: NotificationRunSummary = {
      runId: this.newId(), startedAt: started.toISOString(), completedAt: started.toISOString(), durationMs: 0, skipped: false, stoppedEarly: false, inspected: 0, processed: 0,
      notificationsCreated: 0, lostClaims: 0, retried: 0, failed: 0, remindersRecorded: 0, eventsPurged: 0, notificationsPurged: 0, outbox: { Pending: 0, Processing: 0, Processed: 0, Failed: 0 }, failures: [],
    };
    const fail = (event: WorkflowEvent, recoverable: boolean, code: string) => { if (s.failures.length < 50) s.failures.push({ eventId: event.eventId, type: event.type, recoverable, code }); };

    try {
      if (go()) s.remindersRecorded = await this.#scanMilestones(limit, go);
      if (go()) s.remindersRecorded += await this.#scanEvaluationDeadlines(limit);
      const due = go() ? await this.events.findClaimable(this.now(), limit) : [];
      s.inspected = due.length;
      for (const candidate of due) {
        if (!go()) { s.stoppedEarly = true; break; }
        const claimed = await this.#safely(() => this.events.claim(candidate, this.now(), this.policy.leaseMs), () => null);
        if (claimed === null) { s.lostClaims += 1; continue; }
        try {
          const recipients = await this.resolver.resolve(claimed);
          const text = NOTIFICATION_TEXT[claimed.type];
          const detail = await this.resolver.describe(claimed);
          const now = this.now();
          const created = await this.notifications.createMany(recipients.map((userId) => Notification.create({
            notificationId: this.newId(), recipientUserId: userId, eventId: claimed.eventId, type: claimed.type, ...relatedRecord(claimed),
            title: text.title, message: `${text.message}${detail}`.slice(0, 300), now,
          })));
          s.notificationsCreated += created;
          if (await this.events.markProcessed(claimed, this.now())) s.processed += 1;
          else s.lostClaims += 1; // our lease ran out and another worker finished it; notifications are unique, so nothing was duplicated
        } catch (error) {
          const code = error instanceof AppError ? error.code : "UNEXPECTED_ERROR";
          const unrecoverable = error instanceof WorkflowEventUnprocessableException;
          if (unrecoverable || claimed.attempts >= this.policy.maxAttempts) {
            await this.#safely(() => this.events.markFailed(claimed, unrecoverable ? code : "MAX_ATTEMPTS_EXCEEDED", this.now()), () => false);
            s.failed += 1;
            fail(claimed, false, unrecoverable ? code : "MAX_ATTEMPTS_EXCEEDED");
          } else {
            const delay = Math.min(this.policy.retryBaseMs * 2 ** Math.max(claimed.attempts - 1, 0), this.policy.maxRetryDelayMs);
            await this.#safely(() => this.events.markRetry(claimed, new Date(this.now().getTime() + delay), code), () => false);
            s.retried += 1;
            fail(claimed, true, code);
          }
        }
      }
      if (go()) {
        const t = this.now();
        s.eventsPurged = await this.#safely(() => this.events.deleteProcessedBefore(new Date(t.getTime() - this.policy.processedEventRetentionDays * DAY), 500), () => 0);
        s.notificationsPurged = await this.#safely(() => this.notifications.deleteReadBefore(new Date(t.getTime() - this.policy.readNotificationRetentionDays * DAY), 500), () => 0);
      } else s.stoppedEarly = true;
      s.outbox = await this.#safely(() => this.events.countByStatus(), () => s.outbox);
    } finally {
      const done = this.now();
      s.completedAt = done.toISOString();
      s.durationMs = Math.max(done.getTime() - started.getTime(), 0);
    }
    return s;
  }

  /** A failure of the surrounding bookkeeping (a claim, a status write, a purge) never aborts the run; the next run repairs it. */
  async #safely<T>(work: () => Promise<T>, fallback: () => T): Promise<T> {
    try { return await work(); } catch { return fallback(); }
  }

  /** Stage 10.3A: a reminder for each Active assignment whose evaluation deadline is within `upcomingDays` (idempotent by assignment + deadline). */
  async #scanEvaluationDeadlines(limit: number): Promise<number> {
    if (this.assignments === undefined) return 0;
    const now = this.now();
    let recorded = 0;
    try {
      for (const a of await this.assignments.findActiveWithDeadlineBetween(now, new Date(now.getTime() + this.policy.upcomingDays * DAY), limit)) {
        if (!a.isCounted) continue; // no point reminding a member who has a declared conflict
        const result = await this.recorder.record({
          type: "committee.deadline_approaching", entityType: "committee_assignment", entityId: a.assignmentId, references: { assignmentId: a.assignmentId, tenderId: a.tenderId },
          actorUserId: null, occurredAt: now, discriminator: day(a.evaluationDeadline!),
        });
        if (result === "recorded") recorded += 1;
      }
    } catch { /* best-effort: the next run repeats it (events are idempotent) */ }
    return recorded;
  }

  async #scanMilestones(limit: number, go: () => boolean): Promise<number> {
    const now = this.now();
    let recorded = 0;
    const ranges = [
      { type: "milestone.upcoming" as const, from: now, to: new Date(now.getTime() + this.policy.upcomingDays * DAY) },
      { type: "milestone.overdue" as const, from: new Date(now.getTime() - this.policy.overdueLookbackDays * DAY), to: now },
    ];
    for (const range of ranges) {
      if (!go()) break;
      try {
        for (const milestone of await this.milestones.findDueBetween(range.from, range.to, limit)) {
          const contract = await this.contracts.findById(milestone.contractId);
          if (contract === null || contract.status !== "Active") continue;
          const result = await this.recorder.record({
            type: range.type, entityType: "milestone", entityId: milestone.milestoneId, references: { milestoneId: milestone.milestoneId, contractId: milestone.contractId },
            actorUserId: null, occurredAt: now, discriminator: day(milestone.dueDate),
          });
          if (result === "recorded") recorded += 1;
        }
      } catch { /* the scan is best-effort: the next run repeats it (events are idempotent) */ }
    }
    return recorded;
  }
}
