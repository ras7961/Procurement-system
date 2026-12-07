# SRS traceability: current status

Single current status table. It replaces `STAGE10_TRACEABILITY.md` and `STAGE10_1_TRACEABILITY.md` (their history is in git and in the Project's `claude/stage10-*` documents). Updated after Stage 14.

Statuses: Completed / Partially completed / Not implemented. "Browser" = real Chromium against the demo-mode server and real MongoDB (`npm run test:e2e`, plus the manual drivers in `tests/e2e/`).

## Screens (SRS 3.2)

| SRS screen | Actor | Route(s) | Status | Verified by |
|---|---|---|---|---|
| Login, Sign up (Fig 23, 24) | All / Supplier | /login, /register | Completed. Sign up collects name, email, password; company details are entered in the supplier profile (differs from the mockup, decision pending) | Browser (sign-in for every role, refused Pending/Suspended/Inactive accounts, wrong password) |
| Administrator, Broker, Supplier, Committee dashboards (Fig 25) | Each role | /dashboard | Completed | Browser (every role loads it; no horizontal overflow at 375/768/1280) |
| User management | Administrator | /users, /roles | Completed (create, status, filter; roles read-only; no edit of name/email yet, see improvement plan) | Browser, route and real-Mongo tests |
| Tender list, create/edit, details (Fig 26) | Broker (others read) | /tenders*, /tenders/new, /tenders/[id]/edit | Completed | Browser (create with validation, publish with confirmation) |
| Bid submission (Fig 27) | Supplier | /tenders/[id]/bid, /bids* | Completed | Browser (submit, document upload, list) |
| Bid evaluation (Fig 28) | Committee | /tenders/[id]/evaluation, /committee | Completed | Browser (Stage 10.1 journeys) |
| AI-assisted analysis (Fig 29) | Broker, Committee | /tenders/[id]/analysis | Partially completed: single analysis only, no follow-up questions; never run against a real Ollama model | Unit and route tests with a fake AI client only |
| Supplier profile / management | Supplier, Broker | /suppliers* | Completed | Browser |
| Contract management (Fig 30), amendments, performance | Broker | /contracts* | Completed | Browser (Stage 10.1 journeys) |
| Award approval, authority, reevaluation | Approver, Admin, Committee | /awards*, /authority | Completed | Browser (Stage 10.1 journeys) |
| AI follow-up questions | Admin, Broker, Committee | /tenders/{id}/analysis, POST /api/ai-analyses/{id}/follow-ups | Completed (Stage 12). Real Ollama model NOT yet run: see docs/STAGE12_AI_FOLLOW_UP.md | Unit, adapter over real HTTP (stand-in server), real-MongoDB repository, manual browser run with stand-in |
| Audit log | Administrator | /audit, GET /api/audit-events | Completed (Stage 13): append-only trail of sign-ins, status changes, decisions, document actions; filter by action, record, outcome, date | Unit (entity, recorder, wrapper, controller), real-MongoDB repository, browser |
| Account security | All (change password); Administrator (reset, edit) | /account/password, /users, POST /api/auth/password, PATCH /api/users/{id}, POST /api/users/{id}/password-reset | Completed (Stage 11): lockout after 5 failures, forced change after reset, security headers; see docs/STAGE11_SECURITY_HARDENING.md | Unit (in-memory), real-MongoDB repositories, browser |
| Reports and analytics | Broker, Administrator | /reports | Completed | Route, real-Mongo, responsive |
| Notifications, documents | All | /notifications, embedded | Completed (in-app only; no e-mail) | Browser load, earlier suites |

## Policy decisions that still hold
1. No role change for existing accounts. 2. No self-change and no change of Administrator accounts through the status endpoint. 3. Committee read access is limited to one tender with an Active, conflict-free assignment. 4. Awards are never created from the UI; they come from an evaluation report and are decided by humans. 5. No new roles or permissions. 6. AI only recommends; it never decides an award.

## Verification summary (Stage 14, updated in Stage 13)
- `npm run test:e2e`: 35 browser tests (including the audit log) (sign-in, navigation per role, role enforcement, a broker-to-supplier workflow, responsive at 375/768/1280, audit log).
- `npm test`: unit, route, architecture and (when the Mongo URIs are set) real-MongoDB suites, including demo seeding, isolation and backup/restore round trips.
- CI (`.github/workflows/ci.yml`): typecheck, lint, tests with a MongoDB replica set, build, then the browser tests. The workflow file has been checked as valid YAML and its commands were run locally, but it has **not yet run on GitHub**.

## Known limits
- The SRS mockups were provided as images in Stage 10.2; the colour theme and layout cues were adopted, but pixel-level fidelity to each figure is not verified.
- Remaining gaps are tracked in the Project document `claude/improvement-plan.md`.
