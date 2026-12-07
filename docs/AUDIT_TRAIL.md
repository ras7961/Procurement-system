# Audit trail (Stage 13)

**What it is.** An append-only record of who did what to which record, when, and with what outcome. The Administrator reads it at `/audit` (API: `GET /api/audit-events`, permission `user:manage`). Nobody can edit or delete an event through the application: the repository has no update or delete operation.

**What it stores.** Actor id, name and role (copied at the time), action (for example `tender.publish`, `award.approve`, `auth.login`), record type and id, outcome (`Success`, `Denied`, `Failed`), time, and at most a few short scalar details (for example the new status). It never stores request or response content: no scores, prices, bid or document text, justifications, passwords, tokens or cookies. Any detail key that looks like a secret is rejected by the entity.

**How it is wired.** `withAudit` (src/controllers/auditing.ts) wraps the controllers in the composition root, using the plan in `src/controllers/auditPlans.ts`. Use cases are unchanged. The actor comes only from the session, resolved before the call (so a logout is still attributed). 2xx is `Success`; 401, 403 and 429 are `Denied`; 5xx is `Failed`. Other 4xx (validation, not found, conflict) are not recorded. A failed login is recorded with no actor. To audit another action, add it to the plan.

**Not audited.** Ordinary reads (lists, details, dashboards). Document downloads and AI analysis requests are audited.

**Honest limits.**
- The audit write is not in the same transaction as the business change. If the process dies between the two, that one event is missing.
- A response waits at most 1.5 s for the audit write. If the audit store is slow or down, the request still succeeds and the event may be lost (a warning is logged with the action and error code only).
- Events are not tamper-proof against someone with direct database access; "append-only" applies to the application. Restrict database credentials accordingly.
- There is no retention or archiving policy yet. Backups (see OPERATIONS_BACKUP.md) include the `audit_events` collection.

**Tests.** `tests/unit/audit-trail.test.ts`, `tests/unit/audit-view.test.ts`, `tests/integration/audit-realmongo.test.ts` (real MongoDB), `tests/playwright/audit.spec.ts`.
