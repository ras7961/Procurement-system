# Code Map & Architecture Guide

A file-by-file guide to this repository: what every source file does, how the
layers fit together, and the rules that keep the architecture clean.

This document complements:

- [`STRUCTURE.md`](STRUCTURE.md) - the one-screen directory map.
- The per-layer `README.md` files inside `src/` - the authoritative rules for
  each layer.
- `eslint.config.mjs` and `tests/architecture/dependency-rule.test.ts` - the
  machine-enforced dependency rules.

---

## 1. Clean Architecture at a glance

This project is a Clean Architecture (a.k.a. Onion / Hexagonal) codebase. The
domain is at the centre; everything that touches the outside world (HTTP,
MongoDB, the AI server, the browser) is an adapter at the edge. Dependencies
always point **inward**.

```text
        +-------------------------------------------------------------+
        |  app/          Next.js routes and pages (thin, outermost)   |
        |  presentation/ React UI + browser clients                   |
        +-------------------------------------------------------------+
        |  controllers/  HTTP adapters: parse request -> call usecase  |
        +-------------------------------------------------------------+
        |  repositories/ MongoDB adapters   services/ tech adapters   |
        |  infrastructure/ config, DB connection, composition root    |
        +-------------------------------------------------------------+
        |  usecases/     application workflows (authorize + coordinate)|
        +-------------------------------------------------------------+
        |  interfaces/   PORTS: repository + service contracts         |
        +-------------------------------------------------------------+
        |  entities/     domain models + rules + exceptions (core)    |
        +-------------------------------------------------------------+
        |  shared/       dependency-free utilities (importable anywhere)|
        +-------------------------------------------------------------+
```

### The dependency rule

| Layer | May import | Must NOT import |
|---|---|---|
| `shared/` | only `shared/` | everything else |
| `entities/` | `entities/`, `shared/` | Next.js, React, MongoDB, zod, use cases, adapters |
| `interfaces/` | `entities/`, `shared/` | any concrete implementation |
| `usecases/` | `entities/`, `interfaces/`, `shared/` | MongoDB, Next.js, React, repos, services, infra, presentation |
| `controllers/` | `entities/`, `shared/`, `usecases/`, `zod` | repositories, infrastructure, services, Next.js, React |
| `repositories/` | `entities/`, `interfaces/`, `shared/`, `infrastructure/`, `mongodb` | controllers, presentation, app |
| `services/` | `entities/`, `interfaces/`, `shared/`, `infrastructure/` | MongoDB driver directly, Next.js, React |
| `infrastructure/` (except `container.ts`) | `entities/`, `interfaces/`, `shared/` | controllers, presentation |
| `container.ts` | **every layer** (it is the composition root) | - |
| `presentation/` | `presentation/` only (talks to backend via `fetch`) | use cases, controllers, repos, services, infra, `mongodb`, AI clients |
| `app/` | `presentation/`, `infrastructure/container` | business logic, MongoDB |

`eslint.config.mjs` forbids illegal imports, and
`tests/architecture/dependency-rule.test.ts` fails the build if a new file
crosses a boundary. Route handlers are capped at 40 lines by the same test.

### How one request flows

```text
Browser
  -> src/app/api/<resource>/route.ts         (thin Next.js handler)
  -> controller method (getContainer()...)    (origin check, parse, zod, auth)
  -> AuthorizationGuard / SessionAuthenticator
  -> use case (authorize with STORED role, enforce domain + scope rules)
  -> repository interface -> Mongo*Repository -> MongoDBConnection -> MongoDB
  -> entities (validate state changes)
  -> use case returns a DTO
  -> controller -> apiResponse.ts (envelope + no-store + safe error mapping)
  -> JSON to the browser
```

Reads skip the origin check (they change nothing). State-changing requests go
through `requestSecurity.assertTrustedOrigin` (CSRF) and `readJsonObject`.

---

## 2. `src/shared/` - shared kernel

Plain, dependency-free building blocks that any layer may import.

| File | What it does |
|---|---|
| `types/health.ts` | Plain data shapes for the health report (no logic, no imports). |
| `utilities/redact.ts` | Pure helpers that keep secrets out of logs and error output. |
| `utilities/uuid.ts` | Identifier strategy for new records: random UUID v4 from Web Crypto (`generateId`). |

---

## 3. `src/entities/` - the domain (core)

Pure TypeScript domain models. No persistence, no framework, no I/O. State
changes only through validating methods; `create()/register()` build new
objects, `restore()` rebuilds from stored data, and `toJSON()` never leaks
secrets.

### 3.1 Domain entities

| File | What it is |
|---|---|
| `User.ts` | User account; status transitions (Pending -> Active -> Inactive/Suspended) are guarded methods. |
| `Role.ts` | A role and its permission set. |
| `RolePermissionMatrix.ts` | The approved role-permission table kept as data (the four seed roles). |
| `Tender.ts` | Tender lifecycle (Draft -> Published -> Closed -> Awarded/Cancelled) with guarded operations. |
| `Supplier.ts` | Supplier profile and verification status; profile edits can reset verification. |
| `SupplierAffiliation.ts` | Conflict-of-interest register: a user account is connected to a supplier. |
| `SupplierPerformance.ts` | A human performance assessment of a supplier on one contract. |
| `Bid.ts` | A supplier's bid (proposal, amount, references); immutable-after-deadline rules. |
| `Evaluation.ts` | One committee member's evaluation of one bid (scores, compliance, round). |
| `EvaluationReport.ts` | The committee's report + recommendation for a tender; versioned after reevaluation. |
| `EvaluationResults.ts` | Pure ranking/aggregation of evaluations (decision support, never awards). |
| `EvaluationSetup.ts` | The tender's evaluation methodology (criteria/weights) set before bids exist. |
| `CommitteeAssignment.ts` | Tender-scoped assignment of a committee member + conflict declaration. |
| `CollectiveAnalysis.ts` | Pure comparison of members' scores in the collective committee stage. |
| `DeliberationRecord.ts` | Append-only committee discussion entry. |
| `ComplianceReview.ts` | A person's review note on one compliance-matrix row (never changes scores). |
| `Award.ts` | The record that an evaluation outcome awaits approval (not an award decision). |
| `AwardDecision.ts` | Immutable, append-only human award decision (approve/reject/return). |
| `AwardApprovalAuthority.ts` | Tender-scoped, revocable authority for an official to approve an award. |
| `Reevaluation.ts` | A new evaluation round triggered when an award is returned. |
| `Contract.ts` | Contract for one awarded tender; terms change only via amendments. |
| `ContractAmendment.ts` | Immutable record of a change to contract terms (previous + new values). |
| `ContractMilestone.ts` | A contract stage/deliverable with due date and completion state. |
| `ProcurementDocument.ts` | Document metadata (bytes live in storage, never in MongoDB). |
| `ProcurementRequest.ts` | A procurement request raised before any tender exists. |
| `Notification.ts` | An in-app informational message for one user. |
| `WorkflowEvent.ts` | Durable outbox entry recording a committed workflow step. |
| `AuditEvent.ts` | Append-only audit record: who did what to which record, when, outcome. |
| `AIAnalysis.ts` | The stored result of an AI-assisted analysis (a recommendation only). |
| `AITranslation.ts` | Limits for an on-demand English -> Amharic translation (never stored). |
| `AssistantHistory.ts` | One owner-only assistant turn + optional rating; 90-day retention, no `userId` in JSON. |
| `WorkInbox.ts` | What is awaiting one user's action, assembled from role-scoped reads. |

### 3.2 `entities/exceptions/` - domain errors

All errors extend `AppError` and carry a safe, user-facing `message` plus a
machine-readable code. Technical detail goes in `cause`/`details` (logged
only).

| File | What it holds |
|---|---|
| `AppError.ts` | The centralized application error base class. |
| `index.ts` | Barrel re-export of all exceptions. |
| `AuthenticationExceptions.ts` | `InvalidCredentialsException`, session/auth errors. |
| `PasswordExceptions.ts` | Password hashing/verification failures (never contain the password). |
| `UserExceptions.ts` | User-domain errors (invalid user, status conflicts). |
| `RoleExceptions.ts` | Role-domain errors. |
| `TenderExceptions.ts` | Tender-domain errors (e.g. `TenderClosedException`). |
| `SupplierExceptions.ts` | Supplier-domain errors. |
| `SupplierAffiliationExceptions.ts` | Affiliation-register errors. |
| `BidExceptions.ts` | Bid errors (closed tender, duplicate bid, invalid data...). |
| `EvaluationExceptions.ts` | Evaluation errors (invalid score, incomplete evaluation...). |
| `ReevaluationExceptions.ts` | Reevaluation refusal reasons and errors. |
| `AwardExceptions.ts` | Award/decision errors (missing prerequisites, duplicate award...). |
| `AwardAuthorityExceptions.ts` | Award-authority errors (no/expired/revoked authority...). |
| `ContractExceptions.ts` | Contract/milestone/performance errors. |
| `DocumentExceptions.ts` | Document errors; "not found" and "not visible" deliberately look identical. |
| `NotificationExceptions.ts` | Notification/workflow-event errors (unprocessable events...). |
| `RequestExceptions.ts` | Procurement-request errors. |
| `ReportingExceptions.ts` | Bad dashboard/report request (date, time zone, report name). |
| `AIExceptions.ts` | AI analysis/service errors (never echo prompts, content or keys). |
| `ConfigurationExceptions.ts` | Invalid environment/configuration errors. |
| `DatabaseExceptions.ts` | Database/connection errors. |

---

## 4. `src/interfaces/` - ports (contracts)

The contracts use cases depend on. Implementations live in outer layers.

### 4.1 `interfaces/repositories/` - persistence ports

| File | Contract |
|---|---|
| `AIAnalysisRepositoryInterface.ts` | Create/find/update AI analyses, conditionally on status. |
| `AnalyticsRepositoryInterface.ts` | Read-only reporting queries (no write method exists). |
| `AuditRepositoryInterface.ts` | Insert + read audit events (append-only). |
| `AwardApprovalAuthorityRepositoryInterface.ts` | Create/list/get/revoke tender-scoped authorities. |
| `AwardDecisionRepositoryInterface.ts` | Persist a decision together with its effects (the only path setting a tender Awarded). |
| `AwardRepositoryInterface.ts` | Create/find/list awards; one PendingApproval per tender. |
| `AssistantHistoryRepositoryInterface.ts` | Owner-scoped assistant turns + ratings; counts-only feedback summary. |
| `BidRepositoryInterface.ts` | Create/find/update/withdraw bids; update only changes proposal fields. |
| `bidRepositoryRules.ts` | Pure rules shared by every bid repository implementation. |
| `CommitteeAssignmentRepositoryInterface.ts` | Assign/list/update/remove committee members, conditional on read state. |
| `ComplianceReviewRepositoryInterface.ts` | Upsert one review per matrix row. |
| `ContractRepositoryInterfaces.ts` | Contract, milestone, supplier-performance and amendment stores together. |
| `CredentialStateRepositoryInterface.ts` | Credential flags kept apart from the User entity (e.g. must-change-password). |
| `DeliberationRecordRepositoryInterface.ts` | Append-only deliberation log (no update/delete). |
| `DocumentRepositoryInterface.ts` | Document metadata; unique `(seriesId, version)` decides races. |
| `EvaluationReportRepositoryInterface.ts` | One report per tender-version, never changed or deleted. |
| `EvaluationRepositoryInterface.ts` | Create/find/update evaluations, per bid/evaluator/round. |
| `evaluationRepositoryRules.ts` | Pure rules shared by every evaluation repository implementation. |
| `EvaluationSetupRepositoryInterface.ts` | One methodology record per tender (save creates or replaces). |
| `LoginAttemptRepositoryInterface.ts` | Failed sign-in counters keyed by a one-way hash of the email. |
| `NotificationRepositoryInterface.ts` | User-scoped notification list/count/mark-read with a cursor. |
| `ProcurementRequestRepositoryInterface.ts` | Store/update procurement requests, conditional on version. |
| `ReevaluationRepositoryInterface.ts` | Create/get/complete reevaluations; one Open per tender. |
| `RevokedTokenRepositoryInterface.ts` | Server-side token revocation (so logout really ends a session). |
| `RoleRepositoryInterface.ts` | Role storage + update data shape. |
| `SupplierAffiliationRepositoryInterface.ts` | Append-only affiliations, unique per (supplier, user). |
| `SupplierRepositoryInterface.ts` | Supplier profile storage; update data shape. |
| `supplierRepositoryRules.ts` | Pure rules shared by every supplier repository implementation. |
| `TenderRepositoryInterface.ts` | Tender storage; conditional `update`/`updateStatus`; update data shape. |
| `tenderRepositoryRules.ts` | Pure rules shared by every tender repository implementation. |
| `UserRepositoryInterface.ts` | User storage; `update` data shape. |
| `WorkflowEventRepositoryInterface.ts` | Outbox storage; every state change conditional on `version`. |
| `WorkInboxRepositoryInterface.ts` | Role-scoped reads that make up a user's work inbox. |

### 4.2 `interfaces/services/` - service ports

| File | Contract |
|---|---|
| `AIServiceInterface.ts` | Provider-independent AI operations (implemented by the llama-server adapter). |
| `AITranslationInterface.ts` | On-demand English -> Amharic translation of AI text (never stored). |
| `AwardApproverDirectoryInterface.ts` | Who could decide a tender's award right now (for notifications only). |
| `AwardAuthorityPolicyInterface.ts` | Policy: who may assign/revoke award authority. |
| `AwardCreationPolicyInterface.ts` | Policy: who may create a pending award. |
| `AwardPreparationTriggerInterface.ts` | Internal trigger the evaluation workflow calls after a report is stored. |
| `AwardReconciliationRunnerInterface.ts` | Port behind the scheduled award-reconciliation worker. |
| `ContractPdfRendererInterface.ts` | Turn contract text into a downloadable PDF. |
| `DocumentStorageInterface.ts` | Where document bytes live (server-generated keys). |
| `NotificationRunnerInterface.ts` | Port behind the notification worker. |
| `PasswordGeneratorInterface.ts` | Generate a random temporary password. |
| `PasswordServiceInterface.ts` | Hash and verify passwords. |
| `PdfTextExtractorInterface.ts` | Extract text from a PDF for AI analysis (bounded, never throws). |
| `SystemHealthProbe.ts` | Ask the outside world about application/DB/AI state (Stage 0 diagnostic). |
| `TokenServiceInterface.ts` | Issue/verify/revoke authentication tokens. |
| `WorkflowEventRecorderInterface.ts` | Report that a workflow step committed (write to the outbox). |

---

## 5. `src/usecases/` - application layer

Each use case coordinates entities and talks to the outside world only through
`interfaces/`. It authorizes using the caller's **stored** role, enforces scope
and ownership, and returns plain DTOs. Grouped by module.

### 5.1 `authentication/`

| File | What it does |
|---|---|
| `RegisterSupplierUseCase.ts` | Public supplier self-registration (role Supplier, status Pending fixed). |
| `CreateUserAccountUseCase.ts` | Authorized admin creates Broker/Supplier/Committee accounts (Active). |
| `LoginUseCase.ts` | Generic failure for every bad login; per-email lockout after repeated failures. |
| `LogoutUseCase.ts` | Revokes the token and signals `clearCredentials`. |
| `GetCurrentUserUseCase.ts` | Returns the current user DTO (never the password hash). |
| `AuthenticateSessionUseCase.ts` | Turns a session token into the user; rejects invalid/revoked/expired/inactive. |
| `ChangePasswordUseCase.ts` | A signed-in user changes their own password (current password required). |
| `ResetUserPasswordUseCase.ts` | Admin generates a one-time temporary password for another user. |
| `dtos.ts` | Input/output shapes of the authentication use cases. |
| `passwordPolicy.ts` | New-password length rules (NIST-aligned). |
| `provisionAccount.ts` | Shared steps of the two account-creation use cases. |
| `dummyPasswordHash.ts` | A real Argon2id hash for timing-safe "unknown email" checks. |

### 5.2 `authorization/`

| File | What it does |
|---|---|
| `AuthorizeUseCase.ts` | Reads the user + stored role and requires the permission (fail closed). |
| `SeedRolesUseCase.ts` | Idempotently creates the four approved roles from the matrix. |
| `dtos.ts` | `AuthorizeInput` (userId + permission) shape. |

### 5.3 `tender/` · `supplier/` · `bid/`

| File | What it does |
|---|---|
| `tender/TenderManagementUseCase.ts` | Create/update/publish/close/cancel/delete/get/list tenders with auth + status guards. |
| `tender/dtos.ts` | Tender use-case input/output shapes. |
| `supplier/SupplierManagementUseCase.ts` | Register/get/list/update/verify supplier profiles with scope rules. |
| `supplier/dtos.ts` | Supplier use-case input/output shapes. |
| `bid/BidSubmissionUseCase.ts` | Submit/withdraw/get/list bids; sealed-bid and ownership rules. |
| `bid/SupplierBidTrackingUseCase.ts` | A supplier's own bid tracking (public tender facts only). |
| `bid/dtos.ts` | Bid use-case input/output shapes. |

### 5.4 `evaluation/`

| File | What it does |
|---|---|
| `BidEvaluationUseCase.ts` | Create/score/complete evaluations, compute results, submit reports, deliberations. |
| `CommitteeAssignmentUseCase.ts` | Assign/list/remove committee members; conflict declarations; progress. |
| `EvaluationSetupUseCase.ts` | Set/read a tender's evaluation methodology before bids exist. |
| `ReevaluationUseCase.ts` | Start and manage a controlled new evaluation round after a returned award. |
| `reevaluationRecovery.ts` | Finishes the crash window: a stored replacement report whose reevaluation is still Open. |

### 5.5 `award/`

| File | What it does |
|---|---|
| `CreateAwardUseCase.ts` | Creates a PendingApproval award from a Closed tender's report (awards nothing). |
| `PrepareAwardUseCase.ts` | Internal: prepares a pending award after a report is stored (idempotent). |
| `DecideAwardUseCase.ts` | The human approve/reject/return decision (only path toward Awarded). |
| `CompleteAwardApprovalUseCase.ts` | Internal recovery: rolls an interrupted decision forward. |
| `AwardReconciliationUseCase.ts` | The work behind the scheduled reconciliation worker (reuses recovery code). |
| `ListAwardsUseCase.ts` / `GetAwardUseCase.ts` | Read awards the caller may see, newest first / one award. |
| `awardRules.ts` | Which bid/supplier an award is for (shared by prepare + decide). |
| `awardAccess.ts` | Read access for the named approver on that tender only. |
| `AwardConflictValidator.ts` | Excludes conflicted officials from every decision (fails closed). |
| `AwardApproverDirectory.ts` | Lists officials who could decide now (for notifications only). |
| `AssignAwardApprovalAuthorityUseCase.ts` | Assign scoped authority to an eligible official for one tender. |
| `RevokeAwardApprovalAuthorityUseCase.ts` | Revoke once, with a reason; record kept for audit. |
| `ValidateAwardApprovalAuthorityUseCase.ts` | Does an official currently hold valid authority for a tender? |
| `GetAwardApprovalAuthorityUseCase.ts` | Read authority assignments (needs `user:manage`). |
| `awardAuthorityAdministration.ts` | Shared "who may administer authority" check for assign/revoke. |
| `RecordSupplierAffiliationUseCase.ts` | Internal: record a user <-> supplier affiliation. |

### 5.6 `contract/` · `performance/`

| File | What it does |
|---|---|
| `contract/CreateContractFromAwardUseCase.ts` | The only way to create a contract: from an Approved award (derives winner). |
| `contract/ContractAdministrationUseCase.ts` | Contracts, milestones, amendments, delivery/payment tracking. |
| `contract/ContractDocumentUseCase.ts` | Renders the downloadable contract PDF. |
| `contract/contractAccess.ts` | Shared contract read/write access rules. |
| `performance/SupplierPerformanceUseCase.ts` | Record/read human supplier performance assessments. |

### 5.7 `document/`

| File | What it does |
|---|---|
| `DocumentManagementUseCase.ts` | Upload/list/download/version/delete documents; returns DTOs without keys. |
| `DocumentAccessPolicy.ts` | Who may read/write each entity type; delegates bid access to the bid use case. |
| `DocumentFileValidator.ts` | Pure allowlist + content-signature validation of uploads. |
| `ZipPackageInspector.ts` | Defensive in-memory DOCX/XLSX package inspection (no extraction). |

### 5.8 `notification/`

| File | What it does |
|---|---|
| `WorkflowEventRecorder.ts` | Writes committed workflow events to the durable outbox. |
| `ProcessWorkflowEventsUseCase.ts` | Claims pending events, resolves recipients, creates notifications. |
| `NotificationUseCase.ts` | A user's own list/unread-count/mark-read operations. |
| `NotificationRecipientResolver.ts` | Resolves recipients from stored records, re-checking eligibility. |
| `notificationTemplates.ts` | Fixed, generic texts (never assembled from stored/client data). |

### 5.9 `ai/` · `compliance/` · `assistant/` · `insights/`

| File | What it does |
|---|---|
| `ai/AIDecisionSupportUseCase.ts` | Request/list/read AI analyses and follow-up questions (advisory only). |
| `ai/analysisSources.ts` | Pure: what the AI may see and the facts the system extracts. |
| `ai/bidDocumentTexts.ts` | Reads text from a bid's attached docx/xlsx/csv/pdf for the AI. |
| `ai/validateAIOutput.ts` | Validates model output against real cited sources (provider-independent). |
| `ai/TranslateAssistantAnswerUseCase.ts` | On-demand Amharic translation of an assistant answer (validated, not stored). |
| `ai/TranslateAnalysisUseCase.ts` | On-demand Amharic translation of a stored analysis (validated, not stored). |
| `ai/validateTranslation.ts` | Rejects a translation that adds a decision or loses structure. |
| `compliance/ComplianceMatrixUseCase.ts` | Builds the requirement/criterion evidence matrix and stores reviews. |
| `compliance/complianceMatching.ts` | Pure keyword-evidence finder (does not score or decide). |
| `assistant/AssistantUseCase.ts` | Role-based chat assistant; playbook + the caller's own records, answered as the caller. |
| `assistant/systemKnowledge.ts` | Hand-written pages/actions/preconditions per role, sent as a source. |
| `assistant/allowedRoutes.ts` | Internal-route allow-list for clickable next steps (drops external/unknown links). |
| `assistant/contextBuilders.ts` | Pure formatting of inbox/notifications/awards/assignments/progress/risk/price records. |
| `assistant/retrieval.ts` | Priority-ordered, whole-section context selection up to 40,000 characters + trim note. |
| `assistant/history/*` | Record a turn, read/clear own history, rate a turn, counts-only feedback summary. |
| `assistant/roleGuides.ts` | Fixed role descriptions used by the Amharic translation use case. |
| `insights/ProcurementInsightsUseCase.ts` | Advisory price insights + delay risk for Admin/Broker. |
| `insights/priceAnalysis.ts` | Pure price-intelligence functions (facts/indicators/estimates). |
| `insights/delayRisk.ts` | Pure contract delay-risk indicators. |

### 5.10 `reporting/` · `publicportal/` · `request/` · `audit/` · `user/` · `health/`

| File | What it does |
|---|---|
| `reporting/ProcurementAnalyticsUseCase.ts` | Read-only dashboard/report computation per caller scope. |
| `reporting/ReportingPeriod.ts` | Converts inclusive calendar days + time zone into a half-open instant range. |
| `reporting/reportDefinitions.ts` | Which sections and reports each stored permission allows. |
| `reporting/csv.ts` | RFC 4180 CSV writing + spreadsheet-formula-injection protection. |
| `publicportal/PublicPortalUseCase.ts` | No-sign-in public tender notices, statistics and award info. |
| `request/ProcurementRequestUseCase.ts` | Raise/review/convert procurement requests (before a tender). |
| `audit/AuditRecorder.ts` | Writes audit events; never throws (failures are logged and reported). |
| `audit/AuditTrailUseCase.ts` | Administrator's read-only audit-trail view (needs `user:manage`). |
| `user/UserManagementUseCase.ts` | List/search accounts; approve/activate/deactivate/suspend via User rules. |
| `health/CheckSystemHealthUseCase.ts` | Diagnoses config + database (+ AI) health for the health endpoint. |
| `work/GetWorkInboxUseCase.ts` | Assembles what is awaiting the caller's action from role-scoped reads. |

---

## 6. `src/controllers/` - HTTP interface adapters

Receive a standard Web `Request`, check the origin, validate the body with zod,
authenticate, call a use case, and return a standard `Response` through
`apiResponse.ts`. No business rules, no database access, no Next.js/React.

| File | What it does |
|---|---|
| `apiResponse.ts` | Response envelope, error-to-HTTP mapping, `no-store` headers. |
| `requestSecurity.ts` | CSRF origin check (`assertTrustedOrigin`) + JSON body reader (`readJsonObject`). |
| `sessionCookie.ts` | Session cookie name and attributes. |
| `SessionAuthenticator.ts` | Reads the cookie and authenticates the user (401/403 on failure). |
| `sessionRenewal.ts` | Sliding session: attaches a renewed cookie when one was earned. |
| `AuthorizationGuard.ts` | `require(request, permission)` = authenticate + `AuthorizeUseCase`. |
| `HealthController.ts` | Maps the health use case to 200/503. |
| `AuthenticationController.ts` | register/login/logout/me/change-password endpoints. |
| `authenticationRequests.ts` | zod schemas for auth requests. |
| `UserManagementController.ts` | Users, status changes, roles, password reset. |
| `userManagementRequests.ts` | zod schemas for user management. |
| `TenderController.ts` | Tender CRUD + lifecycle actions. |
| `tenderRequests.ts` | zod schemas for tenders. |
| `SupplierController.ts` | Supplier register/get/list/verify/own-profile. |
| `supplierRequests.ts` | zod schemas for suppliers. |
| `BidController.ts` | Bid submit/get/withdraw. |
| `bidRequests.ts` | zod schemas for bids. |
| `SupplierBidTrackingController.ts` | Supplier "My bids" read endpoints. |
| `EvaluationController.ts` | Evaluations, methodology, results, report, reevaluations, deliberations. |
| `evaluationRequests.ts` | zod schemas for evaluation endpoints. |
| `CommitteeAssignmentController.ts` | Committee assign/list/remove/declaration/deadline/progress. |
| `AwardController.ts` | Award read + approve/reject/return decisions. |
| `awardDecisionRequests.ts` | zod schema for decisions (justification only). |
| `AwardAuthorityController.ts` | Read + assign/revoke award authority. |
| `awardAuthorityRequests.ts` | zod schemas for authority administration. |
| `ContractController.ts` | Contracts, amendments, milestones, performance, PDF. |
| `contractRequests.ts` | zod schemas for contracts. |
| `DocumentController.ts` | Upload/list/get/download/version/delete documents. |
| `documentRequests.ts` | zod schemas + safe `Content-Disposition` for documents. |
| `NotificationController.ts` | List/unread-count/mark-read own notifications. |
| `notificationRequests.ts` | zod schemas for notifications. |
| `AnalyticsController.ts` | Dashboard, report JSON and CSV export. |
| `analyticsRequests.ts` | zod schemas for the period/report parameters. |
| `InsightsController.ts` | Price insights + delay risk. |
| `ComplianceMatrixController.ts` | Compliance matrix read + review write. |
| `ProcurementRequestController.ts` | Procurement request lifecycle endpoints. |
| `procurementRequestRequests.ts` | zod schemas for procurement requests. |
| `AssistantController.ts` | Assistant chat, own history (read/clear), feedback and counts-only feedback summary. |
| `WorkInboxController.ts` | Read-only work inbox for the signed-in user. |
| `AIAnalysisController.ts` | Request/list/read AI analyses and follow-ups. |
| `aiAnalysisRequests.ts` | zod schemas for AI analysis requests. |
| `AuditController.ts` | Read-only audit trail endpoint. |
| `auditRequests.ts` | zod schemas for audit filters. |
| `auditing.ts` | Wraps audited controller methods to record audit events (never fails the request). |
| `auditPlans.ts` | Which controller methods are audited and under what action name. |
| `PublicPortalController.ts` | The only controller with no session check (public, cached). |

---

## 7. `src/repositories/` - MongoDB persistence adapters

Implement the `interfaces/repositories` ports using the shared
`MongoDBConnection`. They map stored documents to entities and back, and never
leak MongoDB types outside this folder.

### 7.1 Repositories

| File | Collection / purpose |
|---|---|
| `MongoUserRepository.ts` | `users`; case-insensitive unique email index. |
| `MongoRoleRepository.ts` | `roles`; unique role name. |
| `MongoRevokedTokenRepository.ts` | `revoked_tokens`; `_id` = token `jti`, TTL cleanup. |
| `MongoTenderRepository.ts` | `tenders`; conditional update/status/delete. |
| `MongoSupplierRepository.ts` | `suppliers`; unique registration-number key. |
| `MongoSupplierAffiliationRepository.ts` | Supplier affiliations (append-only, one per pair). |
| `MongoBidRepository.ts` | `bids`; supporting-document ids only, status rules. |
| `MongoEvaluationRepository.ts` | `evaluations`; one per bid/member/round (+ legacy index drop). |
| `MongoEvaluationSetupRepository.ts` | Per-tender methodology (upsert). |
| `MongoEvaluationReportRepository.ts` | Versioned reports; `tenderId` (v1) or `tenderId#vN`. |
| `MongoCommitteeAssignmentRepository.ts` | Committee assignments, conditional writes. |
| `MongoDeliberationRecordRepository.ts` | Append-only deliberations. |
| `MongoComplianceReviewRepository.ts` | One review per `bidId|kind|index`. |
| `MongoAwardRepository.ts` | `awards`; one PendingApproval per tender, one award per report. |
| `MongoAwardDecisionRepository.ts` | Writes decision + effects; may set tender Awarded (transaction or decision-first). |
| `MongoAwardApprovalAuthorityRepository.ts` | Authorities; unique active key per (user, tender). |
| `MongoReevaluationRepository.ts` | Reevaluations; one Open per tender. |
| `MongoContractRepositories.ts` | Contract, milestone, performance and amendment stores. |
| `MongoDocumentRepository.ts` | Document metadata; unique `(seriesId, version)`. |
| `MongoNotificationRepository.ts` | User-scoped notifications with cursor paging. |
| `MongoWorkflowEventRepository.ts` | Outbox; version-conditional claims. |
| `MongoAnalyticsRepository.ts` | Read-only aggregation queries for dashboard/reports. |
| `MongoAuditRepository.ts` | Insert + read audit events. |
| `MongoCredentialStateRepository.ts` | Credential flags keyed by userId. |
| `MongoLoginAttemptRepository.ts` | Failed-login counters keyed by email hash. |
| `MongoProcurementRequestRepository.ts` | Procurement requests, version-conditional updates. |
| `MongoAIAnalysisRepository.ts` | AI analyses, status-conditional updates. |
| `MongoAssistantHistoryRepository.ts` | `assistant_history`; owner-scoped turns, 90-day TTL, counts-by-role summary. |
| `MongoWorkInboxRepository.ts` | Role-scoped inbox reads for the assistant/work inbox. |

### 7.2 Mappers and shared helpers

| File | What it does |
|---|---|
| `userDocumentMapper.ts` | User entity <-> MongoDB document. |
| `roleDocumentMapper.ts` | Role entity <-> MongoDB document. |
| `tenderDocumentMapper.ts` | Tender entity <-> MongoDB document. |
| `supplierDocumentMapper.ts` | Supplier entity <-> document (lower-cased registration key). |
| `bidDocumentMapper.ts` | Bid entity <-> document (document ids only). |
| `evaluationDocumentMapper.ts` | Evaluation entity <-> document. |
| `awardDocumentMapper.ts` | Award entity <-> document. |
| `awardDecisionDocumentMapper.ts` | Append-only award-decision document. |
| `awardAuthorityDocumentMapper.ts` | Authority document (active-key partial index). |
| `contractDocumentMappers.ts` | Contract / milestone / performance / amendment documents. |
| `aiAnalysisDocumentMapper.ts` | AI analysis entity <-> document. |
| `mongoCollectionRunner.ts` | Shared collection/index helpers (index specs, TTL). |
| `mongoErrors.ts` | Translate driver errors into domain `AppError`s at the boundary. |

---

## 8. `src/services/` - service adapters

Implement the `interfaces/services` ports using external technology.

| File | What it does |
|---|---|
| `Argon2PasswordService.ts` | Argon2id hashing/verification (only this folder imports `argon2`). |
| `JwtTokenService.ts` | HS256 JWTs via `jose`; verifies alg/sig/issuer/audience/expiry + revocation. |
| `RandomPasswordGenerator.ts` | A ~90-bit temporary password from a secure random source. |
| `SystemHealthProbeAdapter.ts` | Implements `SystemHealthProbe` over the infrastructure classes. |
| `ClosedAwardCreationPolicy.ts` | The "nobody may create awards" policy (until the owner decides). |
| `ConfiguredAwardAuthorityPolicy.ts` | Opens authority administration only for configured user ids. |
| `SimplePdfContractRenderer.ts` | Draws an A4 contract PDF with embedded Noto Sans Ethiopic fonts. |
| `UnpdfTextExtractor.ts` | Bounded PDF-to-text extraction via `unpdf` (untrusted input safe). |
| `fonts/` | Noto Sans Ethiopic webfonts + OFL license (for the PDF renderer). |

---

## 9. `src/infrastructure/` - frameworks, drivers, composition root

| File | What it does |
|---|---|
| `container.ts` | **Composition root**: builds every adapter and wires controllers/use cases; the only file importing all layers. |
| `configuration/EnvironmentConfiguration.ts` | Validates environment variables (defaults, production requirements). |
| `configuration/securityHeaders.ts` | Builds HTTP security headers (applied in `next.config.ts`). |
| `configuration/DocumentStorageConfiguration.ts` | Parses document storage dir + max file size settings. |
| `configuration/NotificationWorkerConfiguration.ts` | Notification worker settings (separate from the app schema). |
| `configuration/AwardReconciliationConfiguration.ts` | Award-reconciliation worker settings (separate schema). |
| `configuration/DemoDatabaseGuard.ts` | Safeguards for the isolated demo/test database. |
| `logging/LoggingAndDeploymentConfiguration.ts` | Structured, secret-redacting logging. |
| `database/MongoDBConnection.ts` | The only code that creates/owns the MongoDB client. |
| `database/DatabaseBackup.ts` | Portable logical backup/restore of one database. |
| `storage/LocalDocumentStorage.ts` | Local-disk `DocumentStorageInterface` (private, server-keyed layout). |
| `storage/UnavailableDocumentStorage.ts` | Fails document ops safely (503) when storage is misconfigured. |
| `ai/LlamaServerAIServiceAdapter.ts` | The only place that talks to llama.cpp `/v1/chat/completions`. |
| `ai/LlamaServerStatus.ts` | Availability/context/token probes for the AI server. |
| `ai/contextBudget.ts` | Pure prompt budgeting against a request's context window. |
| `scheduling/InProcessJobs.ts` | In-process periodic jobs (auto-close tenders, deliver notifications). |
| `scheduling/AwardReconciliationWorker.ts` | The award-reconciliation worker runtime. |
| `scheduling/NotificationWorker.ts` | The notification worker runtime. |
| `startup/StartupCheck.ts` | Production start-up configuration check (pure, testable). |
| `startup/GracefulShutdown.ts` | Closes the DB connection and stops job timers on SIGTERM/SIGINT. |

`src/instrumentation.ts` is called once by Next.js at server start: it runs the
start-up check and registers graceful shutdown.

---

## 10. `src/presentation/` - UI adapters

React components, page content and browser helpers. They talk to the backend
only through `fetch` (via `shell/apiClient.ts`), never import use cases or
infrastructure, and never contain business rules. A common pattern is a
**container** (state + fetch) plus a **pure view** (renders state) plus a small
`*View.ts`/`*Client.ts` helper that is unit-tested without a browser.

### 10.1 `shell/` - shared UI infrastructure

| File | What it does |
|---|---|
| `apiClient.ts` | The single browser API helper (typed `api`, query builder, safe errors). |
| `data.ts` | Defensive payload readers (`isObj`, `listOf`) so bad payloads never crash a screen. |
| `navigation.ts` | Role-based nav links (convenience only; the server still authorizes). |
| `ui.tsx` | Shared primitives (buttons, tables, cards, badges, loading/error/empty). |
| `useResource.ts` | Loads a resource with loading/signed-out/forbidden/error states + reload. |
| `useSession.ts` | Reads `/api/auth/me` to decide which controls to SHOW (never authorization). |
| `AppHeader.tsx` | Header container: session + sign-out. |
| `AppHeaderView.tsx` | Header as a pure function of state (+ `isCurrent` active-link helper). |

### 10.2 Feature screens

| Folder / File | What it does |
|---|---|
| `auth/AuthForms.tsx` | Login, register and change-password screens (token stays in the cookie). |
| `auth/authRules.ts` | Pure client-side form checks (the API validates again). |
| `tenders/TenderScreens.tsx` | Tender list/detail/form + committee dashboard list. |
| `tenders/tenderView.ts` | Pure tender helpers (form checks, request bodies, offered actions). |
| `bids/BidScreens.tsx` | Bid submit/list/detail screens. |
| `bids/bidView.ts` | Pure bid display/formatting helpers. |
| `bids/MyBids.tsx` | Supplier "My bids" (own bids only). |
| `bids/ComplianceMatrixPanel.tsx` | Compliance matrix view + per-row human review. |
| `evaluation/EvaluationScreens.tsx` | AI analysis, committee and evaluation screens. |
| `evaluation/evaluationView.ts` | Pure evaluation display helpers/types. |
| `committee/CommitteeScreens.tsx` | "My assignments" committee workspace. |
| `committee/committeeView.ts` | Pure committee-workspace helpers. |
| `awards/AwardScreens.tsx` | Award list + detail (pending awards are recommendations). |
| `awards/ReevaluationPanel.tsx` | Reevaluation history + "start reevaluation" action. |
| `authority/AuthorityPage.tsx` | Award-authority administration (Admin). |
| `contracts/ContractScreens.tsx` | Contract list/detail/create + milestone actions. |
| `contracts/ContractAdminPanels.tsx` | Amendments form + history, other admin panels. |
| `contracts/AwardReference.tsx` | Loads award/tender/bid/supplier facts to write a contract. |
| `contracts/contractView.ts` | Pure contract helpers/types. |
| `documents/DocumentPanel.tsx` | Document list/upload/version/download/delete panel. |
| `documents/DocumentPanelView.tsx` | Pure document-panel rendering. |
| `documents/documentsClient.ts` | Browser client for the document API (progress upload). |
| `documents/documentView.ts` | Display types + pure document helpers. |
| `suppliers/SupplierScreens.tsx` | Supplier list/detail + own profile. |
| `suppliers/supplierView.ts` | Pure supplier helpers/types. |
| `users/UserScreens.tsx` | User management + roles screens. |
| `users/userView.ts` | Pure user-management helpers/types. |
| `requests/RequestScreens.tsx` | Procurement request list/detail/new screens. |
| `requests/requestView.ts` | Pure request helpers/types. |
| `notifications/NotificationList.tsx` | Notifications page container. |
| `notifications/NotificationListView.tsx` | Pure notifications rendering. |
| `notifications/NotificationBell.tsx` | Header bell (unread count, focus refresh, sound). |
| `notifications/NotificationBellView.tsx` | Pure bell rendering + badge formatting. |
| `notifications/notificationsClient.ts` | Browser client for the notification API. |
| `notifications/notificationView.ts` | React-free notification presentation logic. |
| `analytics/Dashboard.tsx`, `DashboardView.tsx` | Dashboard container + pure view. |
| `analytics/Reports.tsx`, `ReportsView.tsx` | Reports container + pure view (incl. CSV export). |
| `analytics/PeriodFilter.tsx` | Date-range filter (browser time zone sent to the server). |
| `analytics/charts.tsx` | Plain-markup bar/column charts (no chart library). |
| `analytics/analyticsClient.ts` | Browser client for dashboard/report API. |
| `analytics/analyticsView.ts` | Pure view helpers/types. |
| `insights/InsightsScreens.tsx` | Price insights + delay-risk screens. |
| `assistant/AssistantPage.tsx` | Role-based chat assistant page. |
| `assistant/AssistantSidebar.tsx` | Floating assistant panel (launcher/dock) used across screens. |
| `assistant/AssistantNextSteps.tsx` | Renders validated clickable next steps and blockers. |
| `assistant/AssistantFeedback.tsx` | Helpful/not helpful rating + optional short comment. |
| `assistant/AssistantHistoryPanel.tsx` | The owner's saved turns, retention note and clear action. |
| `assistant/chat.ts` | Pure chat logic (no React, no I/O). |
| `ai/AnswerText.tsx` | Answer text with an on-demand Amharic translation toggle. |
| `audit/AuditScreens.tsx` | Administrator audit-log screen. |
| `audit/auditView.ts` | Pure audit-view helpers/types. |
| `publicportal/PublicScreens.tsx` | Public portal: tender notices + statistics (no sign-in). |

---

## 11. `src/app/` - Next.js App Router (outermost)

### 11.1 API route handlers (`src/app/api/**/route.ts`)

These are **thin** (max 40 lines, enforced): set `dynamic = "force-dynamic"`
where needed and delegate to a controller from `getContainer()`.

| Area | Routes (method + path) |
|---|---|
| Health | `GET /api/health` |
| Auth | `POST /api/auth/register`, `/login`, `/logout`, `/password`; `GET /api/auth/me` |
| Tenders | `GET`/`POST /api/tenders`; `GET`/`PATCH`/`DELETE /api/tenders/[id]`; `POST /api/tenders/[id]/{publish,close,cancel,finalize-evaluation}`; `GET`/`POST /api/tenders/[id]/ai-analyses`; `PUT`/`GET /api/tenders/[id]/evaluation-setup`; `GET /api/tenders/[id]/evaluation-results`; `POST`/`GET /api/tenders/[id]/evaluation-report`; `GET`/`POST /api/tenders/[id]/deliberations`; `GET /api/tenders/[id]/{collective-evaluation,committee-progress,reevaluations}`; `POST`/`GET /api/tenders/[id]/committee`; `POST /api/tenders/[id]/committee/declaration`; `PATCH`/`DELETE /api/tenders/[id]/committee/[evaluatorId]` |
| Bids | `POST`/`GET /api/bids`; `GET`/`PATCH /api/bids/[id]`; `POST /api/bids/[id]/withdraw`; `GET`/`PUT /api/bids/[id]/compliance-matrix` |
| My bids | `GET /api/my-bids`, `/api/my-bids/[id]` |
| Evaluations | `GET`/`POST /api/evaluations`; `GET`/`PATCH /api/evaluations/[id]`; `POST /api/evaluations/[id]/complete` |
| Committee | `GET /api/committee/assignments` |
| Awards | `GET /api/awards`, `/api/awards/[id]`; `POST /api/awards/[id]/{approve,reject,return,reevaluation}` |
| Authority | `GET`/`POST /api/authority-assignments`; `GET /api/authority-assignments/[id]`; `POST /api/authority-assignments/[id]/revoke` |
| Contracts | `POST`/`GET /api/contracts`; `GET`/`PATCH /api/contracts/[id]`; `POST /api/contracts/[id]/status`; `GET /api/contracts/[id]/{summary,pdf}`; `POST`/`GET /api/contracts/[id]/amendments`; `POST`/`GET /api/contracts/[id]/milestones`; `GET`/`PATCH /api/contracts/[id]/milestones/[milestoneId]`; `POST /api/contracts/[id]/milestones/[milestoneId]/progress`; `POST`/`GET /api/contracts/[id]/performance`; `GET`/`PATCH /api/contracts/[id]/performance/[performanceId]`; `POST /api/contracts/[id]/performance/[performanceId]/complete` |
| Milestones | `GET /api/milestones/overdue` |
| Suppliers | `POST`/`GET /api/suppliers`; `GET`/`PATCH /api/suppliers/[id]`; `POST /api/suppliers/[id]/verification`; `GET /api/suppliers/[id]/performance`; `GET /api/suppliers/me` |
| Users / roles | `GET`/`POST /api/users`; `PATCH /api/users/[id]`; `PATCH /api/users/[id]/status`; `POST /api/users/[id]/password-reset`; `GET /api/roles` |
| Requests | `POST`/`GET /api/requests`; `GET`/`PATCH /api/requests/[id]`; `POST /api/requests/[id]/{submit,start-review,approve,reject,return,cancel,assign-broker,convert}` |
| Notifications | `GET /api/notifications`, `/unread-count`; `POST /api/notifications/[id]/read`, `/read` |
| Analytics | `GET /api/dashboard`, `/api/reports`, `/api/reports/[id]`, `/api/reports/[id]/export` |
| Insights | `GET /api/insights/price/[tenderId]`, `/api/insights/delay-risk` |
| AI | `GET /api/ai-analyses/[id]`; `POST /api/ai-analyses/[id]/{follow-ups,translate}`; `POST /api/assistant`, `/api/assistant/translate`; `GET`/`DELETE /api/assistant/history`; `POST /api/assistant/feedback`; `GET /api/assistant/feedback/summary`; `GET /api/work` |
| Audit | `GET /api/audit-events` |
| Public | `GET /api/public/tenders`, `/api/public/tenders/[id]`, `/api/public/statistics` |

### 11.2 Pages (`src/app/**/page.tsx`)

All pages are thin wrappers that render a `presentation/` component (and set
`dynamic = "force-dynamic"` where they depend on the session).

| Route | Renders |
|---|---|
| `/` (`page.tsx`) | Public landing page (inline SVG artwork, sign-in/register/public links). |
| `/layout.tsx` | Root layout: `globals.css`, metadata, demo banner, `AppHeader`. |
| `/login`, `/register` | `LoginPage`, `RegisterPage` (`auth/AuthForms`). |
| `/account/password` | `ChangePasswordPage` (`auth/AuthForms`). |
| `/dashboard` | `Dashboard` (`analytics`). |
| `/reports` | `Reports` (`analytics`). |
| `/tenders`, `/tenders/new`, `/tenders/[id]`, `/tenders/[id]/edit` | `TenderScreens`. |
| `/tenders/[id]/bid`, `/bids`, `/bids/[id]` | `bids/BidScreens`. |
| `/tenders/[id]/bids` | `bids/BidListPage`. |
| `/tenders/[id]/analysis`, `/tenders/[id]/committee`, `/tenders/[id]/evaluation` | `evaluation/EvaluationScreens`. |
| `/committee`, `/committee/[tenderId]` | `committee/CommitteeScreens`. |
| `/awards`, `/awards/[id]` | `awards/AwardScreens`. |
| `/authority` | `authority/AuthorityPage`. |
| `/contracts`, `/contracts/new`, `/contracts/[id]` | `contracts/ContractScreens`. |
| `/documents` | `DocumentPanel` (entity chosen from query string; server decides access). |
| `/suppliers`, `/suppliers/me`, `/suppliers/[id]` | `suppliers/SupplierScreens`. |
| `/users`, `/roles` | `users/UserScreens`. |
| `/requests`, `/requests/new`, `/requests/[id]` | `requests/RequestScreens`. |
| `/notifications` | `notifications/NotificationList`. |
| `/insights/delay-risk` | `insights/DelayRiskPage`. |
| `/assistant` | `assistant/AssistantPage`. |
| `/audit` | `audit/AuditLogPage`. |
| `/public`, `/public/tenders/[id]` | `publicportal/PublicScreens`. |

`src/app/globals.css` holds the design tokens (Ethiopian-inspired theme) and
component classes used by the presentation layer.

---

## 12. `scripts/` - workers and maintenance

| File | What it does |
|---|---|
| `seed-roles.ts` / `seedRolesRunner.ts` | `npm run seed:roles`: idempotently create the four approved roles. |
| `award-reconciliation-worker.ts` / `awardReconciliationWorkerRunner.ts` | Scheduled award-reconciliation worker (esbuild bundle + entry point). |
| `notification-worker.ts` / `notificationWorkerRunner.ts` | Scheduled notification-delivery worker. |
| `backup-db.ts` | Logical database backup to disk. |
| `llama-smoke.ts` | Smoke-test the local llama-server AI connection. |
| `demo-launch.ts` | Launch the isolated demo environment. |
| `demo-seed.ts` | Seed the demo database. |
| `demo/seeder.ts` | Demo data seeding logic. |
| `demo/data.ts` | Synthetic demo data definitions. |
| `demo/inProcessApi.ts` | In-process API client used by the demo. |
| `ai/make-amharic-pdf.cjs` | Generates an Amharic PDF sample (font/rendering check). |
| `ai/make-synthetic-bid-documents.py` | Generates synthetic bid documents for demos/tests. |
| `ai/make-tiny-llama-model.py` | Builds a tiny GGUF model for offline AI testing. |

---

## 13. `tests/` - test pyramid

| Folder | Purpose |
|---|---|
| `architecture/` | `analyzeImports.ts` + `dependency-rule.test.ts`: enforce the layer boundaries and the 40-line route-handler cap. |
| `unit/` | Fast, in-memory tests of entities, use cases, controllers, view helpers and repositories (with fakes). One suite per module/feature. |
| `integration/` | Real-MongoDB suites (`mongo-*.test.ts`), auth API, AI HTTP adapter, backups; skipped (never "passed") when no DB is available. |
| `live/` | Tests that need a real running llama-server. |
| `e2e/` | Node `.cjs` end-to-end journeys and smoke scripts (admin/security, award/contract, committee, reevaluation, lifecycle). |
| `playwright/` | Browser UI specs (auth, roles, committee, workflow, audit, responsive, security). |
| `support/` | Shared test doubles: `InMemory*Repository`, `FakeAIService`, `fakeMongoCollection`, API "worlds", repository contract suites, fixtures. |

The `support/` folder is where the Clean Architecture pays off in testing: use
cases run against in-memory implementations of the same ports the Mongo
repositories implement, and contract tests check both implementations behave
identically.

---

## 14. Root configuration

| File | What it does |
|---|---|
| `next.config.ts` | Next.js config; applies `securityHeaders.ts`. |
| `tsconfig.json` | TypeScript config + `@/` path alias to `src/`. |
| `eslint.config.mjs` | ESLint + the layer import restrictions (architecture guard). |
| `vitest.config.ts` | Vitest test runner config. |
| `playwright.config.ts` | Playwright browser-test config. |
| `package.json` | Scripts (`dev`, `build`, `test`, `lint`, `typecheck`, `verify`, `seed:roles`, workers) and dependencies. |
| `AGENTS.md` | Notes for coding agents (notably: read the bundled Next.js docs before changing Next-specific code). |
| `.github/workflows/ci.yml` | CI pipeline. |
| `docs/` | System/API/architecture/database/operations documentation + staged design records. |

---

## 15. Conventions to follow when adding code

1. **Put each file in the innermost layer that can own it.** Domain rule ->
   entity; orchestration -> use case; persistence -> repository; HTTP -> controller.
2. **Depend on ports, not adapters.** Use cases import from `interfaces/`, never
   from `repositories/`, `services/` or `infrastructure/`.
3. **Wire new classes in `container.ts`.** It is the only place allowed to know
   every layer.
4. **Keep route handlers and pages thin.** Delegate to a controller / presentation
   component; the architecture test enforces the line limit.
5. **Validate at the edge, decide in the domain.** zod checks shape in
   controllers; business rules live in entities/use cases.
6. **Fail closed and keep messages safe.** Throw `AppError` subclasses; never
   leak secrets, storage keys, or why a specific official/winner was refused.
7. **Exactly one browser API helper.** Presentation code calls `shell/apiClient.ts`
   (or a feature `*Client.ts` over it); it never names a user, role or scope.
8. **Prefer pure helpers for testability.** Logic that can be pure (rules,
   budgeting, formatting, ranking) lives in its own dependency-free module.
