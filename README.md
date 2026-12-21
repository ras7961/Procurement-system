# Procurement System

AI-Assisted Broker-Centric Procurement Evaluation and Contract Administration System for Public Organizations.

![alt text](<img/Screenshot 2026-12-21 093900.png>)

The system covers the complete public procurement lifecycle: procurement requests, tender preparation and publishing, supplier bid submission, committee evaluation, award approval, contract and milestone administration, in-app notifications, dashboards, reports and an AI assistant. It is built as a role-based web application with a Next.js frontend, REST API, MongoDB persistence and background workers for notifications and award reconciliation.

## What the system does

![alt text](<img/Screenshot 2026-12-21 094021.png>)

- **Role-based access:** Administrators manage users, roles, suppliers and system oversight; Procurement Brokers create and manage tenders, evaluate procurement requests and administer contracts; Suppliers register, manage their profile and submit bids; Evaluation Committee members are assigned to tenders, declare conflicts of interest and submit independent evaluations.
- **Controlled procurement workflow:** business rules, separation of duties, conflict-of-interest checks and status transitions are enforced by backend use cases and authorization checks, not only by the user interface.
- **AI decision support:** the AI assistant can explain workflows, answer role-specific questions and help reviewers analyse tenders and bids, but it is advisory only. It never scores, ranks, approves, rejects or awards.
- **Traceability and notifications:** important workflow steps create durable events that become in-app notifications, and consequential actions are recorded in an audit trail. Dashboards and reports are read-only views over persisted procurement data.
- **Document and contract management:** authorized users attach and version documents, manage contract terms and amendments, track milestones, record supplier performance and view overdue milestones.

## End-to-end procurement workflow

![alt text](<img/Screenshot 2026-12-21 094037.png>)

1. **Procurement request:** a request is submitted, reviewed and approved. A Procurement Broker can assign it and convert an approved request into a tender.
2. **Tender setup:** the broker prepares the tender, defines its evaluation setup and eligibility requirements, assigns committee members and publishes the tender when ready. Published tenders accept bids until the submission deadline, after which they automatically close.
3. **Bid submission:** registered suppliers maintain their profile and submit a technical and financial bid while the tender is Published and before its deadline. Bids remain sealed until the tender closes; a supplier may withdraw a submitted bid under the allowed rules.
4. **Evaluation committee:** counted committee members declare any conflict of interest and evaluate bids independently. The committee completes its evaluation, resolves collective readiness and submits the evaluation report with a ranked recommendation.
5. **Award preparation and approval:** a pending award is prepared from the completed evaluation report. An official with valid, conflict-free approval authority for that tender approves, rejects or returns the award. The broker and other interested parties cannot decide their own award.
6. **Reevaluation (when needed):** a returned award can trigger a controlled reevaluation round. A replacement report is stored as a new version; earlier reports, scores and decisions remain readable as history.
7. **Contract administration:** an approved award can become a contract. The broker or Administrator activates, suspends, resumes, completes or terminates the contract, records amendments, tracks milestones and records supplier performance. Suppliers can read their own non-Draft contracts.
8. **Monitoring, notifications and audit:** workflow events create in-app notifications for the right recipients, the header bell shows unread counts, dashboards and reports summarize procurement activity, the audit log records consequential actions and the AI assistant answers questions using only data the signed-in user is allowed to see.

## Who uses the system

![alt text](<img/Screenshot 2026-12-21 094115.png>)

| Role                     | Main responsibilities                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Administrator**        | Manage users, roles, suppliers and oversight views; review audit and reports.                                           |
| **Procurement Broker**   | Manage procurement requests and tenders, assign evaluation committees, prepare awards, create and administer contracts. |
| **Supplier**             | Maintain the company profile and submit or withdraw bids on published tenders.                                          |
| **Evaluation Committee** | Evaluate assigned tenders, declare conflicts of interest and complete evaluation reports.                               |

Features are added stage by stage following the SRS, SDD and ODD. See the stage sections below for the detailed rules, APIs, tests and known limitations of each module.

## Stack

Next.js (App Router) + React + TypeScript, MongoDB, llama.cpp llama-server (added in a later stage), Vitest, ESLint.

## Getting started

### Run it locally, step by step

**Prerequisites**

- **Node.js 20.9 or newer** (developed on Node 22) and npm.
- **Git**.
- **MongoDB** reachable from your machine: either a local server or a MongoDB Atlas cluster. For a quick local server with Docker:
  ```bash
  docker run -d --name procurement-mongo -p 27017:27017 mongo:7
  ```

**1. Clone the repository**

```bash
git clone https://github.com/ras7961/Procurement-system.git
cd Procurement-system
```

**2. Install the packages**

```bash
npm ci          # clean install from package-lock.json (use "npm install" if you prefer)
```

**3. Create your environment file**

Copy the template, then edit it:

```bash
# macOS / Linux / Git Bash
cp .env.example .env.local

# Windows PowerShell
Copy-Item .env.example .env.local
```

Set at least these two values in `.env.local`:

```env
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB_NAME=procurement
```

For Atlas, use your `mongodb+srv://...` connection string. Everything else in `.env.example` is optional; the AI features stay off until you set `CLOUD_AI_API_KEY` (cloud, recommended) or `LLAMA_SERVER_URL` (local).

**4. Create the roles** (once per database, before anyone registers; safe to repeat)

```bash
npm run seed:roles
```

**5. Start the application**

```bash
npm run dev
```

Open <http://localhost:3000>. Check the health endpoint at <http://localhost:3000/api/health>: it returns `200` when the configuration is valid and MongoDB is reachable, and `503` otherwise. The response never contains secrets or connection strings. Since Stage 22 it also reports the local AI server separately as `checks.ai` (`available`, `unavailable` or `not_configured`); an AI problem never makes the application unhealthy.

**Optional: create an administrator** (there is no self-service admin sign-up)

Set `ADMIN_EMAIL`, `ADMIN_FULL_NAME` and `ADMIN_PASSWORD` in `.env.local`, then:

```bash
npm run create:admin
```

**Optional: AI assistant.** The recommended setup is a **free cloud model as the primary provider**, with the local `llama-server` as the fallback. Cloud AI is tried first; if it is unreachable, rate-limited, times out or returns an invalid reply, the local model answers instead. Configure one or both:

- **Cloud (recommended, fast, free tier).** [Google Gemini](https://aistudio.google.com/apikey) is the default: set `CLOUD_AI_API_KEY` and leave the rest, or override the OpenAI-compatible endpoint. Gemini 3.5 Flash Lite (the default) has a free tier, a very large context (good for long procurement documents), fast responses and reliable JSON output. Alternatives with the same code: **Groq** (fastest; `CLOUD_AI_BASE_URL=https://api.groq.com/openai/v1`, `CLOUD_AI_MODEL=llama-3.3-70b-versatile`) or **OpenRouter** (`https://openrouter.ai/api/v1`, a `:free` model).
- **Local (fallback).** Run a llama.cpp `llama-server` and set `LLAMA_SERVER_URL=http://localhost:8080` (plus an optional `LLAMA_MODEL_NAME`).

```env
CLOUD_AI_API_KEY=your-gemini-api-key
LLAMA_SERVER_URL=http://localhost:8080
```

With neither configured, the assistant answers "unavailable" and every other feature keeps working. The cloud key stays server-side and is never returned by an HTTP endpoint or written to logs.

**Optional: demo mode** with synthetic data in a separate database. Put the `.env.demo.example` values into `.env.local` (a `procurement_demo` database and a 12+ character `DEMO_SEED_PASSWORD`), then:

```bash
npm run demo:seed
npm run demo:dev        # http://localhost:3100 with a yellow DEMO MODE banner
```

Useful checks before opening a pull request: `npm run typecheck`, `npm run lint`, `npm test`, or all three with `npm run verify`.

## Environment variables

| Variable                                 | Required          | Default                                         | Purpose                                                                                                                                                                                                                                                                                              |
| ---------------------------------------- | ----------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI`                            | yes               | none                                            | MongoDB connection string (`mongodb://` or `mongodb+srv://`)                                                                                                                                                                                                                                         |
| `MONGODB_DB_NAME`                        | yes               | none                                            | Database name                                                                                                                                                                                                                                                                                        |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS`    | no                | `5000`                                          | How long to wait for MongoDB before failing                                                                                                                                                                                                                                                          |
| `APP_ORIGIN`                             | **in production** | `http://localhost:3000`                         | The application's own origin (scheme, host, optional port; no path, no trailing slash). POST requests are accepted only from this origin (CSRF protection)                                                                                                                                           |
| `IN_PROCESS_JOBS`                        | no                | on                                              | Set to `false` to stop the in-process background jobs (automatic closing of tenders at their deadline, and delivery of notifications). Always off when `NODE_ENV=test`. Use it when you run the separate workers instead                                                                             |
| `IN_PROCESS_JOBS_INTERVAL_SECONDS`       | no                | `60`                                            | How often the in-process jobs run (clamped to 5â€“3600)                                                                                                                                                                                                                                              |
| `JWT_SECRET`                             | **in production** | random per process                              | HS256 signing secret, at least 32 random characters                                                                                                                                                                                                                                                  |
| `JWT_ISSUER` / `JWT_AUDIENCE`            | no                | `procurement-system` / `procurement-system-api` | Token issuer and audience                                                                                                                                                                                                                                                                            |
| `JWT_ACCESS_TOKEN_TTL_SECONDS`           | no                | `3600`                                          | Session IDLE timeout in seconds (60 to 3600), renewed by activity (Stage 20)                                                                                                                                                                                                                         |
| `JWT_SESSION_MAX_LIFETIME_SECONDS`       | no                | `28800`                                         | Absolute session lifetime from sign-in (60 to 28800 = 8 h), never extended; must be at least the idle timeout (Stage 20)                                                                                                                                                                             |
| `CLOUD_AI_ENABLED`                       | no                | `true`                                          | `false` disables the cloud provider (the local llama-server is then used alone)                                                                                                                                                                                                                      |
| `CLOUD_AI_API_KEY`                       | for cloud AI      | none                                            | API key for the cloud provider. Setting it turns cloud AI on as the **primary** provider                                                                                                                                                                                                             |
| `CLOUD_AI_BASE_URL`                      | no                | Gemini OpenAI endpoint                          | Full base URL including the API version path; `/chat/completions` is appended. Defaults to `https://generativelanguage.googleapis.com/v1beta/openai`                                                                                                                                                 |
| `CLOUD_AI_MODEL`                         | no                | `gemini-3.5-flash-lite`                         | Model name sent to the cloud provider                                                                                                                                                                                                                                                                |
| `CLOUD_AI_TIMEOUT_MS`                    | no                | `60000`                                         | Cloud request timeout, 1000 to 300000. On timeout the local fallback is tried                                                                                                                                                                                                                        |
| `CLOUD_AI_MAX_OUTPUT_TOKENS`             | no                | `2048`                                          | Longest cloud reply, 256 to 8192                                                                                                                                                                                                                                                                     |
| `CLOUD_AI_TRANSLATION_MAX_OUTPUT_TOKENS` | no                | `8192`                                          | Longest cloud Amharic translation reply, 256 to 8192                                                                                                                                                                                                                                                 |
| `CLOUD_AI_TRANSLATION_TIMEOUT_MS`        | no                | `60000`                                         | Cloud Amharic translation timeout, 1000 to 300000                                                                                                                                                                                                                                                    |
| `LLAMA_SERVER_URL`                       | fallback AI       | none                                            | Origin of your local llama.cpp `llama-server` (for example `http://localhost:8080`; no path). Used as the fallback when cloud AI is not configured or fails. Without it, or with `AI_ENABLED=false`, the AI assistant answers "unavailable" if the cloud is also off. No API key is needed or stored |
| `LLAMA_MODEL_NAME`                       | no                | none                                            | A label for the model, shown on analyses (llama-server serves whichever GGUF it was started with)                                                                                                                                                                                                    |
| `LLAMA_SERVER_TIMEOUT_MS`                | no                | `60000`                                         | AI request timeout, 1000 to 300000                                                                                                                                                                                                                                                                   |
| `AI_ENABLED`                             | no                | `true`                                          | `false` switches the AI assistant off                                                                                                                                                                                                                                                                |
| `AI_MAX_OUTPUT_TOKENS`                   | no                | `2048`                                          | Longest AI reply, 256 to 8192                                                                                                                                                                                                                                                                        |
| `AI_HEALTH_TIMEOUT_MS`                   | no                | `2000`                                          | Short timeout for the quick llama-server probes (`/health`, `/props`, `/slots`, `/tokenize`), 200 to 10000 (Stage 22)                                                                                                                                                                                |
| `LLAMA_CONTEXT_TOKENS`                   | no                | none                                            | Optional: tokens ONE request may use, 512 to 2097152. Caps what the server reports and is the fallback when `/props` cannot be read (Stage 22)                                                                                                                                                       |
| `AI_TRANSLATION_MAX_OUTPUT_TOKENS`       | no                | `8192`                                          | Longest Amharic translation reply, 256 to 8192 (Stage 27). Amharic needs more tokens per character than English                                                                                                                                                                                      |
| `AI_TRANSLATION_TIMEOUT_MS`              | no                | `60000`                                         | Amharic translation timeout, 1000 to 300000 (Stage 27)                                                                                                                                                                                                                                               |
| `LOG_LEVEL`                              | no                | `info`                                          | `info`, `warn` or `error`                                                                                                                                                                                                                                                                            |
| `NODE_ENV`                               | no                | `development`                                   | Set by Next.js                                                                                                                                                                                                                                                                                       |

## Authentication API (Stage 1E)

| Method | Path                 | Purpose                                                                                                              |
| ------ | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/auth/register` | Public supplier registration. Always creates a **Pending** Supplier; role, status and permissions cannot be sent     |
| POST   | `/api/auth/login`    | Sets the `procurement_session` cookie (HttpOnly, SameSite=Lax, Secure in production). The token is never in the JSON |
| POST   | `/api/auth/logout`   | Revokes the token and clears the cookie. Idempotent                                                                  |
| GET    | `/api/auth/me`       | The current user, read from the database                                                                             |

Every response is JSON (`{ success, data, message }` or `{ success: false, error: { code, message } }`) with `Cache-Control: no-store`. Every POST must come from `APP_ORIGIN` (an `Origin` header, or a `Referer` as fallback) and must send `Content-Type: application/json`; command-line clients therefore need `-H "Origin: <APP_ORIGIN>"`. There is no CORS support. Administrator account creation is not exposed over HTTP yet.

## Roles and authorization (Stage 1F)

**Seed the four roles** (Administrator, Procurement Broker, Supplier, Evaluation Committee) once per database, before anyone registers:

```bash
npm run seed:roles
```

It reads `MONGODB_URI` and `MONGODB_DB_NAME` from the environment, or from `.env.local` / `.env`. It is safe to repeat: missing roles are created from the approved matrix (`RolePermissionMatrix.ts`); an existing role is never changed, and if its permissions differ from the matrix it is reported as "Customized (kept as stored)". It creates **no users and no administrator account**. Exit code 1 means a conflict or a database problem.

**Protect a future route.** The controller calls the guard first, inside its normal try/catch:

```ts
const { user, requiresScopeCheck } = await this.guard.require(
  request,
  "tender:create",
);
```

`guard` is `getContainer().authorizationGuard` (an `AuthorizationGuard`). It authenticates the session, then reads the user and the role from MongoDB and checks that the role holds the permission. The role in the token is never used, so a suspended, deleted or re-roled user loses access on the next request. Failures are 401 `AUTHENTICATION_REQUIRED`, 403 `ACCOUNT_INACTIVE` and 403 `UNAUTHORIZED_ACCESS`; if permission data cannot be read the request fails with a generic 5xx and nothing is granted. When `requiresScopeCheck` is true (Suppliers' own records, Evaluation Committee members' assigned tenders) the module's use case must still check ownership or assignment; general RBAC does not.

## Contract administration (Stage 5)

Routes under `/api/contracts`, `/api/milestones/overdue` and `/api/suppliers/[id]/performance` (writes need `contract:manage`, reads `contract:read`; no new roles or permissions).

- **Creation gate:** a contract can be created only for a tender whose status is `Awarded`. No endpoint currently moves a tender to `Awarded` (there is no award-approval module), so creation is inactive in a running system until one exists. Closed tenders, completed evaluations, reports and AI analyses never create contracts.
- Official terms change only through amendments (previous values are preserved); milestones track delivery and verification; payments are planned amounts only, nothing is paid or processed.
- Supplier performance is a human-scored record; AI output never feeds it. Suppliers can read their own non-Draft contracts, never change them, and have no performance access.

## Award approval authority (Stage 6A)

Foundation only: no award decision, award record or contract integration exists yet, and the `TENDER_NOT_AWARDED` contract gate is unchanged.

- An existing official receives explicit, tender-scoped, revocable authority (`AwardApprovalAuthority`). It is not a role or a permission; the four roles and the permission matrix are untouched.
- Use cases: assign, revoke, get/list, validate. Validation fails closed (unknown/inactive official, no or expired or revoked authority, wrong tender, unmatched organization).
- **Who may assign or revoke is an undecided policy.** It is the `AwardAuthorityPolicyInterface` port, wired to a closed policy (nobody), so there are no assign/revoke endpoints. Only read endpoints (`GET /api/authority-assignments`, `/api/authority-assignments/[id]`, `user:manage`) exist.
- There is no organization model; `organizationId` is stored (always null) for future scoping.

## Award management (Stage 6B)

Pending awards only: an `Award` references the tender, its evaluation report, the recommended bid and that bid's supplier. It approves nothing, does not set a tender to Awarded, and creates no contract; the `TENDER_NOT_AWARDED` gate is unchanged.

- `CreateAwardUseCase` takes only the tender id. The report, bid and supplier are derived from stored records and checked against the Stage 3 report (Closed tender, complete report, single qualified top-ranked recommendation, bid of that tender and not withdrawn, eligible supplier).
- **Who may create an award is an undecided policy.** It is the `AwardCreationPolicyInterface` port, wired to a closed policy (nobody), so there is no create endpoint.
- Read endpoints `GET /api/awards` and `/api/awards/[id]` use `evaluation:read` with the existing scope rules (Administrator all, Broker own tenders, counted committee members assigned tenders; no Suppliers).
- One pending award per tender is enforced by a unique partial index (`tenderId`, `status = PendingApproval`).

## Award approval workflow (Stage 6C)

Award **preparation** and **approval** are separate. No contract is created (Stage 6D).

- **Preparation is internal.** `PrepareAwardUseCase` (port `AwardPreparationTriggerInterface`) runs after `BidEvaluationUseCase.submitReport` stores a report. It takes only the tender id and applies the Stage 6B rules (`awardRules.ts`); a failure is logged and never fails the report. It is idempotent and has no HTTP route. `ClosedAwardCreationPolicy` still blocks user-initiated creation.
- **Lifecycle:** `PendingApproval` -> `Approved` | `Rejected` | `ReturnedForReevaluation` (terminal; never overwritten). Each decision is an immutable, append-only `AwardDecision` (one per award; unique `awardId` index).
- **Decision endpoints:** `POST /api/awards/[id]/approve|reject|return`, body `{ justification }` only (required, 1-2000 chars, for every decision). Session identity only; CSRF origin check; no-store. They need **no role permission**: `DecideAwardUseCase` requires a valid Stage 6A authority for that tender and applies separation of duties (the tender's Broker, and anyone with a committee assignment, an evaluation or the report submission on that tender, are refused).
- **Approval -> Awarded:** only `MongoAwardDecisionRepository.record()` sets a tender Closed -> Awarded, only for an approval and only if the tender is still Closed.
  - **Replica set / mongos:** one MongoDB transaction (decision, award, tender): `atomic: true`.
  - **Standalone MongoDB (no transactions): decision-first.** The decision record is inserted first (its unique `awardId` is an exclusive claim), then the award, then the tender, each step conditional and idempotent (`atomic: false`; atomicity is not claimed). An interruption leaves a decision whose effects are incomplete, never a decided award without a decision and never an Awarded tender without an Approved award. `reconcile()` rolls it forward; `DecideAwardUseCase` and a colliding `record()` run it automatically, and `CompleteAwardApprovalUseCase.executeAll()` sweeps (no HTTP route). It refuses to repair from nothing and never awards a tender that is no longer Closed.
- **Testing end to end today:** the authority assignment policy is still closed, so tests insert an `AwardApprovalAuthority` directly through the repository. Until the owner decides who may assign authority, a real deployment cannot grant it through the API.
- A returned or rejected award stays as history. Stage 3 allows one report per tender, so no replacement award can be prepared until a reevaluation workflow exists (open policy question).

## Scripts

| Command                               | What it does                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev` / `build` / `start`     | Run, build and serve the app                                                                                              |
| `npm run typecheck`                   | TypeScript type check                                                                                                     |
| `npm run lint`                        | ESLint (includes layer import restrictions)                                                                               |
| `npm test`                            | All automated tests                                                                                                       |
| `npm run test:architecture`           | Only the dependency-rule checks                                                                                           |
| `npm run verify`                      | typecheck + lint + tests                                                                                                  |
| `npm run seed:roles`                  | Create the four approved roles (idempotent, creates no users)                                                             |
| `npm run worker:award-reconciliation` | Scheduled award reconciliation worker (Stage 6G; off unless `AWARD_RECONCILIATION_ENABLED=true`; `-- --once` for one run) |

### Testing award decisions against a real MongoDB (Stage 6C)

`tests/integration/mongo-award-decision.test.ts` needs real servers named by `MONGODB_TEST_REPLICA_URI` (a replica set: real transactions, rollback, write conflicts) and `MONGODB_TEST_STANDALONE_URI` (a standalone `mongod`: the decision-first fallback, including a child process that is `SIGKILL`ed mid-decision). Without them those tests are reported as skipped.

### Testing against a real MongoDB

`tests/integration/mongodb-connection.test.ts` runs the real-database tests when it can reach a MongoDB. Otherwise they are reported as **skipped** (never as passed).

```bash
MONGODB_TEST_URI="mongodb://127.0.0.1:27017" npm test
```

`tests/integration/auth-api.test.ts` runs the full authentication API scenarios (the same ones as `tests/unit/auth-api.test.ts`) against a real MongoDB, and the token revocation tests use the same targets. The TTL-cleanup test runs only on the in-memory server (it runs MongoDB with a 1-second TTL monitor) and is skipped with `MONGODB_TEST_URI`.

Without `MONGODB_TEST_URI`, it tries to start an in-memory MongoDB, which downloads a `mongod` binary on first use (set `MONGOMS_SYSTEM_BINARY` to use a local `mongod` instead). The repository integration tests use a throw-away database with a random name and drop only that database. If no MongoDB is available they are reported as skipped.

## Contracts from approved awards (Stage 6D)

A contract can be created **only from an Approved award**. `POST /api/contracts` takes `{ awardId, ...terms }` (strict body; `tenderId`, `supplierId`, `bidId` and any other winner-determining field are rejected with 400) and is handled by `CreateContractFromAwardUseCase`, the only code that calls `Contract.create`.

Order: authenticate and authorise (`contract:manage`, Administrator or Broker; a Broker only for their own tender, otherwise "not found") â†’ load the award â†’ safe-retry check â†’ award is `Approved` â†’ exactly one immutable `AwardDecision`, `Approved`, matching the award (references and `awardVersionAfter`) â†’ tender exists and is `Awarded` â†’ the tender's evaluation report is the award's report and recommends its bid â†’ the bid exists, belongs to the tender and to the selected supplier and is not withdrawn â†’ the supplier exists, is not `Rejected` and has an Active account â†’ create the Draft contract. The tender, bid, supplier, report and broker are **derived from stored records**, never from the request.

`Contract` carries immutable `awardId`, `evaluationReportId`, `bidId`, `tenderId`, `supplierId`; updates and amendments never change them (the repository strips them from every update). Unique indexes `tenderId_unique` and `awardId_unique` (plus `contractReference_unique`) make concurrent requests safe: one contract is stored. An identical retry (same award, same caller, same terms) returns the existing contract with 200 (`created: false`); any other second request is `409 DUPLICATE_CONTRACT`. Refusals use `AWARD_NOT_APPROVED`, `TENDER_NOT_AWARDED` or `CONTRACT_ORIGIN_INVALID` (with a `reason`). AI is not involved, and no role or permission was added.

Real-MongoDB tests (`tests/integration/mongo-contract-award.test.ts`) run when `MONGODB_TEST_REPLICA_URI` and/or `MONGODB_TEST_STANDALONE_URI` are set, and are reported as skipped otherwise.

## Award governance and conflict of interest (Stage 6E)

**Authority administration is closed until the institution names who may do it.** `POST /api/authority-assignments` (assign) and `POST /api/authority-assignments/[id]/revoke` exist, but they are allowed only for the specific user accounts listed in `AWARD_AUTHORITY_ADMIN_USER_IDS` (comma-separated user ids, up to 20). Unset, empty, malformed (any bad entry) or unreadable configuration means **nobody**: every call is 403. The list names _people_, never roles: an Administrator has no authority-administration right by being an Administrator, `user:manage` is not a substitute, and a Supplier account is refused even if listed. Being listed does not make anyone an approver: assignment still refuses self-assignment, Supplier and inactive targets, unknown tenders (scope is exactly one tender), past expiries and duplicates; revocation needs a reason and works once; expiry and revocation are re-checked at every decision. The acting user is always the session user, bodies are strict, the same-origin (CSRF) check applies, responses are `no-store`. Reading records still needs `user:manage`. The permission matrix and the four roles are unchanged. **Operational step:** set the variable to the ids of the officials the institution has authorised, then restart the application; leave it unset to keep administration closed.

**One conflict check for every decision.** `AwardConflictValidator` is called by `DecideAwardUseCase` for approve, reject and return, against persisted records of the tender only, and fails closed (a missing report/setup, a bid whose supplier cannot be found, or any repository error refuses the decision). It excludes: the tender's broker; the report submitter; any committee assignee, evaluation author; whoever assigned or removed a committee member; whoever last configured the evaluation methodology; the user account of any supplier that bid on the tender (winner, loser, **withdrawn bidders included**, whatever the user's role); and any user with a recorded `SupplierAffiliation` to such a supplier. It runs again immediately before the write together with the authority check. Pagination (500 per page) is followed to the end. Refusals return a generic 403 (the category goes to the audit log, no supplier or bid is named); every attempt (recorded or refused) is logged with the session user, award, decision, outcome, code and the checks applied, never justifications or bid content.

**Affiliation data.** `SupplierAffiliation` (supplier, user, basis, recordedBy, recordedAt; append-only, unique per supplier and user) complements `Supplier.userId` so officials of any role connected to a bidder in another way can be excluded. It is recorded by `RecordSupplierAffiliationUseCase` (internal, no endpoint; governed by the same closed policy). Real-MongoDB tests: `tests/integration/mongo-award-governance.test.ts` (needs `MONGODB_TEST_REPLICA_URI` and/or `MONGODB_TEST_STANDALONE_URI`; skipped otherwise).

## Reevaluation and replacement evaluation reports (Stage 6F)

When an official returns an award for reevaluation (6C), the committee can run a controlled new evaluation round. Nothing is edited or deleted; AI plays no part and nothing is awarded automatically.

- **Start:** `POST /api/awards/[id]/reevaluation` (empty body). Needs the existing `evaluation:manage` permission, the Evaluation Committee role and a counted (Active, conflict-free) assignment on that award's tender; anyone else sees "not found". Brokers, Administrators and Suppliers cannot. The award must be `ReturnedForReevaluation` with its stored return decision, the tender `Closed`, and the award built on the tender's current report. The reason is copied from the stored decision's justification, never from the request. A repeat request returns the same reevaluation (200).
- **Rounds:** the reevaluation opens round N+1. New evaluations carry `round`; round 1 evaluations and scores stay as they were and can no longer be changed. Results can be read per round (`?round=`).
- **Replacement report:** the existing report endpoint; it only works while a reevaluation is open. The new report has `version` N+1, `supersedesReportId` and `reevaluationId`; the previous report is untouched and readable (`?version=`). The highest version is the one current report, and the reevaluation is then marked `Completed`.
- **Award restart:** the returned award and its decision stay as they are (terminal). The internal award preparation creates a NEW `PendingApproval` award for the replacement report. The old award is stale (decide and contract checks compare it with the current report), so it can be neither approved nor turned into a contract. The new award goes through the normal 6E authority and conflict checks, which now exclude the submitters of every report version.
- **Read:** `GET /api/tenders/[id]/reevaluations` (Administrator, owning Broker, counted committee members; not Suppliers).
- **Data:** new `reevaluations` collection (unique per award, per tender and round, and one `Open` per tender); reports gain `tenderId`, `version`, `supersedesReportId`, `reevaluationId` with unique (tender, version) and one-replacement-per-report indexes; evaluations gain `round`, and the unique index becomes (bid, evaluator, round). The old `bidId_evaluatorId_unique` index is dropped automatically on first use (one-time, idempotent). Documents from before 6F read as round/version 1.
- **Crash windows:** a replacement report stored before its reevaluation is marked Completed is finished by the next evaluation or reevaluation request (idempotent). A new award missing after a stored report is created by the next `prepare` call. There is no scheduled reconciliation (Stage 6G).
- **Audit:** `reevaluation_initiated`, `reevaluation_repeated` and `reevaluation_refused` lines (who, award, round, code; no supplier, bid, score or justification text).

Known limitations / open policy: committee membership stays frozen once a report exists (the same members re-evaluate); evaluator-side bidder-affiliation checks are not part of Stage 3; a pre-6F evaluation without a round and a new round-1 evaluation for the same bid and evaluator would not collide (only possible for data created mid-evaluation before the upgrade); no limit on the number of rounds is defined.

## Scheduled award reconciliation (Stage 6G)

Recovery of interrupted award decisions used to happen only when someone touched the award. A dedicated worker now runs it on a schedule. It **finishes work that was already decided**; it never records, approves, rejects or returns an award, never creates a contract, and never edits history (decisions, reports, scores, committee, authorities, affiliations).

**Scheduling model and deployment.** The worker is a separate long-lived Node process, not part of the Next.js server. Next.js `instrumentation.register()` runs once per server instance in every runtime (serverless instances, dev reloads, several `next start` replicas), so it is not a reliable place for a persistent schedule, and importing a route or module never starts anything. Run one worker process next to the application (a service, container or process manager entry), with the same environment as the web app (`MONGODB_URI`, `MONGODB_DB_NAME`, ...). `npm run worker:award-reconciliation` bundles the script with esbuild (a dev dependency, so build where dev dependencies exist, then ship `.worker-build/` and `node_modules`) and starts `node .worker-build/award-reconciliation-worker.mjs`. Add `-- --once` for a single run (cron or an operator): exit 0 clean, 2 if records failed, 1 for bad configuration.

**Configuration** (read from the environment, validated separately from the web app so a worker mistake never stops the site; problems are reported by variable name only):

| Variable                                | Default | Meaning                                                                                                         |
| --------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `AWARD_RECONCILIATION_ENABLED`          | `false` | Must be `true`, or the worker prints "disabled" and exits 0. Nothing starts in tests or development by default. |
| `AWARD_RECONCILIATION_INTERVAL_SECONDS` | `60`    | 10 to 3600. Measured from the end of one run to the start of the next.                                          |
| `AWARD_RECONCILIATION_BATCH_SIZE`       | `200`   | 1 to 1000 records per step in one run.                                                                          |

**What a run does** (`AwardReconciliationUseCase`, reusing the existing recovery code):

1. _Interrupted decisions (6C)._ Finds awards whose stored decision is not fully applied: PendingApproval awards that already have a decision, and Approved awards whose tender is still Closed. Then `reconcile` rolls each forward (award, then for an approval the tender). Awards with nothing to finish are never loaded, so history and ordinary pending awards cannot crowd a real case out of the batch (the old sweep looked only at the first 200 of each status). Before an approval is rolled forward its award must rest on the tender's current report; a superseded report fails closed.
2. _Open reevaluations (6F)._ A reevaluation whose replacement report is stored is marked Completed.
3. _Award restart (6F)._ A returned award whose tender now has a newer report and no newer award gets its replacement award from the existing `PrepareAwardUseCase` (PendingApproval, awards nothing).

**Retry and failure handling.** Each record is handled on its own; one failure never stops the rest. A domain error (missing or inconsistent source records, 4xx) is an _unrecoverable inconsistency_: it fails closed and is reported with an award/tender id and a code. Anything else (database trouble) is _recoverable_ and the next run retries it, because nothing is marked done on failure.

**Concurrency and locking (decision).** No distributed lock or lease is used. Every effect is a conditional single-document write or a unique-index insert (award update only from PendingApproval at the recorded version, tender only from Closed, reevaluation completion only from Open, one pending award per tender and one award per report), so several workers, or a worker plus a request-driven recovery, cannot duplicate or overwrite an effect: the loser finds the work done. This is exercised with concurrent runs on a real replica set and a real standalone server. A lease would add a collection, expiry handling and stale-owner risks without adding safety. Within one process a run guard prevents overlap, and a second worker cannot start in the same process.

**Observability.** Each run logs `runId`, start/end, duration, inspected, reconciled (decisions, reevaluations, awards restarted), already consistent, failed, recoverable and unrecoverable counts, and failures as ids and codes (a warning when any failed). Never logged: bid data, scores, documents, justification text, connection strings, error messages or secrets. No audit event is written (the immutable decision already is the audit record).

**Operating it.** Start: `AWARD_RECONCILIATION_ENABLED=true npm run worker:award-reconciliation`. Stop: SIGINT or SIGTERM; it finishes the record in progress, closes the database and exits 0. Monitor: the "Award reconciliation run finished/failed" log lines; a repeating `unrecoverableInconsistencies` or `STALE_REPORT` needs a person.

**Failure scenarios.** Worker crash mid-run: harmless, the next run repeats the conditional writes. Database down: runs report recoverable failures and retry each interval. Worker not running: behaviour is as in 6C/6F (recovery on the next request for that award). Two workers: duplicate reads only.

**Known limitations.** An approved award whose tender is missing or no longer Closed is reported at the run that finds it (when it is still a pending-with-decision case) but is not rediscovered afterwards, because finding it would mean scanning every approved award; the tender is never changed. Decided awards without a decision record are only detected when examined individually (they cannot arise from the code paths). The award-restart check looks at the newest returned awards first (up to the batch size). One run does not reconcile contracts, notifications or anything outside the award and reevaluation workflow. The worker needs the same environment as the web app because it uses the same composition root.

## Notifications and workflow events (Stage 7)

In-app notifications only (no e-mail/SMS/push). Notifications are generated from **trusted backend workflow events**, never from client input.

**Design (outbox pattern).** After a business change is committed, the use case records a workflow event in the `workflow_events` collection with a deterministic `eventKey` (`type:entityId[:discriminator]`, unique index), so recording the same event twice stores it once. A separate worker claims pending events (version-conditional update with a lease), resolves recipients from stored records, creates notifications (unique `(eventId, recipientUserId)` index) and marks the event processed. No notification exists before the business change has committed. Every state change is a single-document atomic update, so behaviour is identical on a standalone MongoDB and on a replica set; no transactions are needed.

**Events.** tender published/closed/cancelled; bid submitted/withdrawn; evaluation report completed/replaced; award pending approval/approved/rejected/returned; reevaluation initiated; contract created/activated/suspended/resumed/completed/terminated; milestone upcoming/overdue (found by a state-based scan of a bounded date window).

**Recipients** are resolved server-side from stored records and re-checked at processing time (account Active and the role currently holds the needed permission). Counted committee members only; award approvers via `AwardApproverDirectory`; the acting user is excluded. Notification text is fixed per type and carries no scores, prices, justifications or names.

**API** (authentication only; a user sees only their own notifications): `GET /api/notifications` (`unread`, `limit` 1-100, `cursor`), `GET /api/notifications/unread-count`, `POST /api/notifications/:id/read`, `POST /api/notifications/read` (`{notificationIds}` or `{all:true}`). Another user's notification answers 404.

**UI.** Bell with unread count in the header (refreshes on load and window focus, no polling timer) and a `/notifications` page with list, mark read, empty/loading/error states. Links go to the authorized API resource of the related record because entity pages do not exist yet.

**Worker.** Separate from the award reconciliation worker, disabled by default.

```
npm run worker:notifications:build
NOTIFICATION_WORKER_ENABLED=true npm run worker:notifications        # add --once for a single pass
```

Variables: `NOTIFICATION_WORKER_ENABLED`, `NOTIFICATION_WORKER_INTERVAL_SECONDS` (5-3600, default 15), `NOTIFICATION_WORKER_BATCH_SIZE` (1-500, 100), `NOTIFICATION_WORKER_LEASE_SECONDS` (30-3600, 120), `NOTIFICATION_WORKER_MAX_ATTEMPTS` (1-20, 5), `NOTIFICATION_MILESTONE_UPCOMING_DAYS` (1-60, 7), `NOTIFICATION_READ_RETENTION_DAYS` (7-3650, 90). Exit codes: 0 clean/disabled, 1 invalid configuration, 2 run failure under `--once`. Transient errors retry with exponential backoff; records that no longer exist fail finally. A worker that dies mid-event is recovered after its lease expires.

**Known limitations.** Between a business commit and the outbox insert there is a short crash window; it is mitigated, not eliminated, by idempotent re-announcement on retries and by the milestone scan, but an event can be lost if the process dies in that window and the action is never repeated. Suppliers are not notified of rejection; Administrators are not recipients by default; retention deletes only notifications already read and processed events older than the retention period.

## Procurement document management (Stage 8)

![alt text](<img/Screenshot 2026-12-01 141904.png>)

Authorized users upload, list, download, version and (where allowed) delete documents attached to tenders, supplier profiles, bids, evaluations, awards, contracts and contract milestones. It adds no role and no permission: every entity type reuses the permission that already governs that entity.

**Investigation findings and risks that shaped the design.** Before this stage no upload, storage or document entity existed (bids and milestones only hold free-text _references_). Risks addressed: (1) bid contents are sealed until the tender closes, so document access must not be re-implemented per module; (2) guessable ids / direct storage keys / download URLs; (3) path traversal and client-chosen file names; (4) renamed executables and macro Office files; (5) a document failure changing a procurement decision; (6) AI reading documents.

**Architecture (Clean Architecture).** `ProcurementDocument` entity (named to avoid the DOM `Document`) Â· `DocumentRepositoryInterface` + `MongoDocumentRepository` (metadata only, `documents` collection) Â· `DocumentStorageInterface` + `LocalDocumentStorage` (bytes, outside the web root) Â· `DocumentFileValidator` (pure) Â· `DocumentAccessPolicy` (who may do what) Â· `DocumentManagementUseCase` Â· `DocumentController` + routes Â· `src/presentation/documents` UI. Wired in `container.ts`. Bytes are never stored in MongoDB.

**Metadata.** documentId, seriesId, version, entityType, entityId, category, original filename (normalized, display only), storage key (internal, never returned), server-decided MIME type, size, SHA-256, description, status (Active/Deleted), uploadedBy, uploadedAt, deletedBy/At. Access classification is not stored: it is derived from entity type and category. Nothing about owner, status, MIME type or entity relations is taken from the client.

**Categories.** tender: specification, terms_and_conditions, technical_requirements, attachment, amendment Â· supplier: business_registration, qualification, certificate, other_supporting Â· bid: technical_proposal, financial_proposal, compliance, attachment Â· evaluation: evaluation_supporting (entityId = tender) Â· award: award_supporting Â· contract: signed_contract, attachment, amendment, supporting Â· milestone: delivery_evidence, progress_report, supporting.

**Upload validation.** Raw request body (not multipart) so the size limit applies while reading (413 as soon as it is passed; default 10 MiB). Allowlist: pdf, docx, xlsx, csv, jpg/jpeg, png. Checks: empty file; filename normalized (base name, controls and bidi marks removed, executable-looking extension anywhere in the name refused); a declared MIME type must fit the extension; content signature must match (`%PDF-`, JPEG, PNG; docx/xlsx must be a well-formed ZIP package with `[Content_Types].xml` and `word/` or `xl/`, no `vbaProject.bin`, no executables, no `..` paths; csv must be valid UTF-8 text without control characters). The stored MIME type comes from the content. **Not implemented: malware scanning, archive extraction, content rendering.** Passing validation does not prove a file is safe; CSV files can contain spreadsheet formulas, so downloads are always attachments.

**Storage.** `LocalDocumentStorage`: keys are server-generated 32-hex values (anything else is refused, so `..`, separators and client text are impossible), laid out as `<root>/<2 chars>/<key>`, files 0600 / directories 0700, written to a private temp file, fsynced and renamed (a failed write leaves nothing readable). A failed metadata insert after the bytes were written removes the bytes again; if that cleanup also fails the orphan is logged (a private unreferenced file). Every download re-verifies size and SHA-256 and refuses on mismatch.

**Authorization.** Entity scope is re-read from storage on every call; a caller outside it gets 404 identical to "does not exist"; role-level refusals are 403. READ: tender (Admin; owning Broker; Suppliers while Published; counted committee members) Â· supplier (staff; the supplier itself) Â· **bid: exactly the existing bid read rules, obtained by asking `BidSubmissionUseCase.getBid`** (sealed until Closed; owning Broker/Admin; counted committee members, never a withdrawn bid; the owning Supplier) Â· evaluation (Admin, owning Broker, counted members) Â· award (as awards; never Suppliers) Â· contract / milestone (the existing contract access rules). WRITE: tender (tender:update, Draft or Published; delete Draft only) Â· supplier (own profile, or staff) Â· bid (owning Supplier, bid Submitted, tender Published and before its deadline) Â· evaluation (counted member, tender Closed, no report yet; only the uploader may version or delete) Â· award (owner/Admin, PendingApproval) Â· contract / milestone (owner/Admin, contract Draft/Active/Suspended, milestone not Completed; delete only while Draft). Financial proposals follow the same rule as their bid. Committee conflict-of-interest follows the existing `isCounted` rule.

**Sealed-bid protection.** There is no separate bid rule to drift: document access asks the bid use case. Listing, metadata, downloading by id, and by guessed id all fail with the same 404 as a missing document, so file names and existence do not leak. Bid documents become fixed when the submission period ends or the bid is withdrawn. AI modules do not import any document code, and no document module imports AI (structural test).

**Lifecycle, versioning, retention.** Uploads are immutable. A new version is a new record (version n+1, unique `(seriesId, version)` index decides races) and the old bytes are kept; the current version is the highest non-deleted one. Delete is soft (the whole series is marked Deleted); records and bytes are kept. Documents of a started contract and published-tender documents cannot be deleted, only superseded. No purge exists: **the institution's retention period is an open policy decision.**

**API.** `POST /api/documents?entityType&entityId&category&filename[&description]` (raw body) Â· `GET /api/documents?entityType&entityId[&includeHistory=true]` Â· `GET|PATCH|DELETE /api/documents/:id` (PATCH changes only the description) Â· `GET /api/documents/:id/content` (download) Â· `POST /api/documents/:id/versions?filename[&description]`. Authentication on every route; state-changing calls also require the application's own origin. Responses never contain storage keys, paths or uploader ids. Downloads: `Content-Disposition: attachment` with an RFC 5987 name, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; sandbox`.

**UI.** `/documents?entityType=â€¦&entityId=â€¦` shows the panel: category choice (only the categories of that entity type), file picker, description, upload progress, list with size/date/version, download, new version, delete, and loading / empty / error / not-available states. No entity detail pages exist yet, so the panel is a standalone page. Buttons are visible to anyone who can see the list; the server decides.

**Configuration.** `DOCUMENT_STORAGE_DIR` (absolute; default `<cwd>/storage/documents`, git-ignored; must not be inside `public`, `src` or `.next`) and `DOCUMENT_MAX_FILE_BYTES` (1024 to 52428800, default 10 MiB). If misconfigured, document operations answer 503 and the rest of the system keeps working.

**Deployment.** Put the storage directory on a persistent, backed-up volume that only the application user can read; with several app servers use shared storage (the local implementation is single-server) or add another `DocumentStorageInterface` implementation. Back up the `documents` collection and the storage directory together. Put a reverse-proxy body-size limit in front of the app as well.

**Known limitations.** No malware scanning Â· no notifications for documents (none are emitted, so none can leak) Â· bid and milestone _reference_ fields on existing records are not linked to uploaded documents Â· Suppliers cannot upload milestone delivery evidence (no permission exists; Brokers upload on their behalf) Â· award documents reuse `tender:update` because no award permission exists Â· files are held in memory during upload/download (hence the size limit) Â· a crash between writing bytes and inserting the record can leave an unreferenced private file Â· a delete of a multi-version series is several single-document updates and can be retried if interrupted Â· no UI link from other pages.

### Stage 8.1 security and integrity audit

What the audit found and changed (only verified defects; no new roles, permissions, dependencies or policy):

- **DOCX/XLSX package inspection** (`ZipPackageInspector`). The archive is parsed strictly **in memory, never extracted to disk**: limits of 2,000 entries, 255-byte names, 100 MB per entry, 200 MB total uncompressed and a 200:1 ratio (above 1 MB); every deflated entry is really inflated through a counting sink that stops at the declared size, so a lying header or a zip bomb cannot exhaust memory. Rejected: encrypted entries, ZIP64, unknown methods, duplicate (case-insensitive) names, unsafe names (`..`, absolute, backslash, control characters), a central/local header mismatch, entries outside the file or overlapping each other, a hidden second end-of-directory record in a comment or trailing bytes, macro/executable parts, and packages that mix `word/`, `xl/` and `ppt/` roots.
- **Rules re-checked after the bytes are stored.** An upload that was authorized, then outlived the bid deadline (or the tender status) while its bytes were being written, is refused and its bytes removed.
- **Ambiguous metadata failures.** If creating the record fails with an unclear outcome (e.g. a timeout after the insert), the record is looked up: if it exists the upload is reported as done and the bytes stay; if the lookup also fails the bytes are **kept** and the case is logged (an unreferenced file is harmless; a record pointing at deleted bytes is not).
- **Multi-version delete is retry-safe.** Versions are marked oldest first, so a failure leaves the newest visible; repeating the delete with _any_ id of the series, even one already deleted, finishes it. A series with nothing Active answers 404.
- **Per-record cap**: at most 200 document records (versions and deleted ones included) per tender, bid, contract, etc., because soft delete keeps the bytes. Over the cap the answer is 409 `DOCUMENT_CHANGE_NOT_ALLOWED`.
- **Audit trail.** Upload, version, download, delete and description changes carry document id, record type and id, version and actor; refused reads (`denied`), refused writes (`refused`), storage and metadata failures (`failed`) and checksum/size/missing-file failures (`integrity_failed`) are logged as warnings with a reason code. Never file names, descriptions or content. A failing log sink is swallowed and can never change the outcome.

Verified as correct and left unchanged: scope is re-read on every call; out-of-scope ids answer 404 exactly like unknown ids; sealed bid documents follow `BidSubmissionUseCase.getBid`; download re-verifies size and SHA-256; mutating routes require a same-origin `Origin` (a missing header is refused).

**Policy decisions deliberately NOT changed** (they need an owner decision and, for some, a new permission): award documents reuse `tender:update`; committee members who are counted may read financial-proposal documents once a bid is open (same as the bid itself); evaluation documents are visible by tender scope before the report exists; suppliers cannot attach milestone delivery evidence (no permission exists for it); soft-deleted bytes are never purged (no retention policy).

**Known limitations**: no malware scanning (no scanner is configured); PDF validation is signature-only; uploads are buffered in memory (size limited, but no global concurrency limit); orphaned or temporary files left by a crash are not swept automatically; DOCX/XLSX inspection checks structure, not the XML inside parts.

**Skipped tests.** Without MongoDB environment variables the real-database suites are skipped (212 tests), never reported as passed. With `MONGODB_TEST_REPLICA_URI`, `MONGODB_TEST_STANDALONE_URI` and `MONGODB_TEST_URI` set, the skips drop to 4 (intentional, topology-specific). The new real-database suite is `tests/integration/mongo-documents-integrity.test.ts`; the rest of the Stage 8.1 tests use in-memory doubles and are labelled as such.

## Procurement dashboard, reports and analytics (Stage 9)

![alt text](<img/Screenshot 2026-12-21 094139.png>)

A **read-only** reporting module: `/dashboard` (summary cards and charts) and `/reports` (row-level reports and CSV export). It aggregates existing persisted data; it has no write path (`AnalyticsRepositoryInterface` contains only queries), and a test proves that running every dashboard and report changes no stored record. It does not touch any workflow (evaluation, award approval, contracts, milestones). AI is not involved.

**Layers.** `ProcurementAnalyticsUseCase` (+ `ReportingPeriod`, `csv`, `reportDefinitions`) in `usecases/reporting`; `AnalyticsRepositoryInterface`; `MongoAnalyticsRepository` (MongoDB aggregations); `AnalyticsController` + `analyticsRequests`; four GET routes; React views in `presentation/analytics` (no chart library was added: bars and columns are plain markup with the numbers as text, plus a table for each trend).

### API (all GET, authenticated, `Cache-Control: no-store`)

| Endpoint                                                          | Purpose                                            |
| ----------------------------------------------------------------- | -------------------------------------------------- |
| `/api/dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD&timeZone=Area/City` | cards, charts and lists for the caller's own scope |
| `/api/reports`                                                    | the reports the caller may run                     |
| `/api/reports/{reportId}` (same query)                            | one report as JSON                                 |
| `/api/reports/{reportId}/export` (same query)                     | the same report as a CSV download                  |

Only the three period parameters are accepted. Unknown or repeated parameters answer `400 INVALID_REPORT_REQUEST`; a request can never name a user, role or scope. A report that does not exist and a report the caller's role may not run both answer `404 REPORT_NOT_FOUND`.

### Date range

`from` and `to` are calendar days, **both inclusive**, read in the named IANA `timeZone` (the browser's zone is sent by the UI; default `UTC`). They become the half-open instant range `[start of from, start of the day after to)` in that zone, daylight-saving changes included, so a record at 00:30 local time on 1 February is in February whatever the server's zone is. No dates = all time; only `to` = from the beginning; only `from` = up to today. At most 1,830 days; `from` after `to`, impossible dates and unknown zones are refused. Time series use day buckets up to 62 days, Monday-start week buckets up to 400 days, otherwise months, computed in the same zone; a bounded period shows quiet buckets as zero.

### Metric definitions

Every card is sent to the screen with its definition (`How each figure is calculated`). **Activity** metrics follow the period; **portfolio** metrics describe the situation right now and ignore it (marked "right now" on each card).

| Metric                                                           | Definition                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Total / Draft / Published / Closed / Awarded / Cancelled tenders | tenders **created in the period**, each counted once in its current status                                                                                                                                                                  |
| Total bids received                                              | bids **submitted in the period** on tenders that are Closed or Awarded, withdrawn bids included; bids on tenders still open are **sealed and not counted** (the screen says how many tenders are sealed). A Supplier sees only its own bids |
| Pending award approvals                                          | tenders whose **current award** (the most recently created award of the tender) is PendingApproval now. A tender with a returned/replaced award is counted once                                                                             |
| Active / Completed / Suspended / Terminated contracts            | contracts in that status now                                                                                                                                                                                                                |
| Overdue milestones                                               | not Completed and due date before now (the existing `ContractMilestone.isOverdue` rule)                                                                                                                                                     |
| Upcoming milestones                                              | not Completed and due from now up to 30 days ahead                                                                                                                                                                                          |
| Award status chart                                               | the current award of each tender, by status, for awards created in the period                                                                                                                                                               |
| Contract status chart                                            | contracts created in the period, by current status                                                                                                                                                                                          |
| Contracts approaching completion                                 | Active contracts ending within 60 days                                                                                                                                                                                                      |
| Suppliers registered                                             | supplier profiles whose registration date is in the period                                                                                                                                                                                  |
| Supplier activity                                                | per supplier: bids (unsealed tenders in scope) and contracts (in scope) in the period                                                                                                                                                       |
| Supplier performance                                             | count and plain average of the overall score of **Completed** human performance evaluations on the contracts in scope. No ranking and no recommendation is computed                                                                         |

Metrics that cannot be computed from stored data are not shown (for example, no spend or savings figures).

### Reports

Tender summary, Tender participation, Bid statistics, Award summary, Contract summary, Milestone status, Supplier activity, Supplier performance summary. Each shows a heading, reporting period (and what the period filters), generation time, the caller's scope, a summary and the rows (at most 5,000; a truncation notice appears when more exist). Bid statistics are **counts only**: no proposal, price or score is ever part of a report. Rows contain human references (titles, contract reference, company name), never internal ids, user ids, broker ids or secrets.

### Who sees what (no new roles or permissions)

Each section requires the **existing** stored read permission and uses the same scope as the owning module; permissions are read from storage on every call.

| Role                 | Sections                                                                | Scope                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Administrator        | tenders, bids, awards, contracts and milestones, suppliers, performance | everything (bids of open tenders still sealed)                                                                                        |
| Procurement Broker   | same                                                                    | own tenders, their bids/awards, own contracts and milestones; supplier counts are system-wide (as supplier listing is)                |
| Evaluation Committee | tenders, bids, awards                                                   | only tenders with an Active assignment and a "no conflict" declaration; withdrawn bids hidden; no contracts, suppliers or performance |
| Supplier             | tenders, bids, contracts and milestones                                 | Published tenders; own bids (all statuses) and own non-Draft contracts; no other supplier's participation, no awards, no performance  |

A role with no reporting permission, an unknown role name or an inactive account is refused (fail closed). Out-of-scope data is simply not in the result. Scope filters are part of the aggregation pipeline, so out-of-scope records are never read into the application.

### CSV export

Rendered from the **same report object** that the screen shows (so what is exported is what was authorized). UTF-8 with BOM, CRLF lines, RFC 4180 quoting, a title/period/timestamp preamble, and the header row even for an empty result. Text cells starting with `=`, `+`, `-`, `@`, tab or carriage return (after optional spaces) are prefixed with `'` so spreadsheets never run them; real numbers and dates are written as such; control characters are removed. Served as an attachment with `no-store` and `nosniff`. No PDF export was implemented.

### Performance

Single aggregations per metric, run in parallel, returning small grouped results (row lists are capped). Staff bid queries start from the scoped, unsealed tenders (`brokerId` index) and join bids through the existing `(tenderId, ...)` index; contracts use `(brokerId, createdAt)` / `(supplierId, createdAt)`; milestone and award joins use `_id`. **No index was added** and no cache was introduced (a cache would need per-user, per-scope invalidation). Measured on a real replica set with 3,000 tenders, 12,000 bids, 1,500 contracts and 6,000 milestones: dashboard 0.5â€“0.9 s per role, each report under 0.6 s.

### Tests

- `tests/unit/reporting-period-csv.test.ts`: pure (period/timezone/DST/buckets, CSV escaping and formula injection).
- `tests/unit/reporting-analytics.test.ts`: **in-memory** users/roles with a recording **fake** analytics repository (scope derivation, section gating, fail-closed cases, shape).
- `tests/unit/analytics-ui.test.ts`: views rendered to static markup and the client against a fake fetch.
- `tests/integration/mongo-analytics.test.ts`: **real MongoDB** (replica set 27111 and standalone 27118): exact numbers per role on a seeded dataset (`tests/support/analyticsSeed.ts`), sealed bids, committee conflicts, current-award dedupe, timezone boundaries, reports, CSV, controller validation, read-only proof, index use.
- `tests/integration/mongo-analytics-scale.test.ts`: **real MongoDB** (replica set), timings on thousands of records.
  Without the Mongo environment variables the real-database suites are skipped, never reported as passed.

### Known limitations and policy decisions

- **Reporting authorization policy (Stage 9.1).** The approved matrix (`RolePermissionMatrix.ts`, unchanged) gives `report:read` to the Administrator (yes) and the Evaluation Committee (restricted), not to the Broker or Supplier. Resolution without broadening anyone's access: `report:read` is now **required** for the Administrator and Committee on every dashboard, report-list, report and CSV call (checked against the STORED role on each request; a role that lost it is refused with 403). The Broker's and Supplier's reporting stays what it was: a view of records they already read, derived from the read permissions they hold (`tender:read`, `bid:read`/`bid:submit`, `evaluation:read`, `contract:read`, `supplier:read`) and limited to their own scope. Brokers get no system-wide access. If the Broker should instead hold `report:read` (restricted) in the matrix, that is a separate SRS/permission decision that also needs a role re-seed, because an existing stored role is never changed by seeding.
- **Final access by role.** Administrator: all records, all sections. Broker: own tenders (and their bids once Closed/Awarded, awards, contracts, milestones), supplier activity and performance for those, no other broker's data. Committee: tenders where the user has an Active assignment and no declared conflict; bids (never Withdrawn) once the tender is Closed/Awarded, and awards; no contracts, suppliers or performance. Supplier: published tenders, own bids and own non-draft contracts only; no awards, competitors, performance or supplier lists. Unknown or custom role names are refused. A report the role may not run is 404, the same as a nonexistent one.
- Milestone overdue/upcoming follow the existing definition and are not limited by contract status (a milestone of a Terminated contract that was never completed counts as overdue).
- Bids on open tenders are not counted for anyone but their own Supplier (sealed-bid rule); counts of withdrawn bids are included for Administrator/Broker and hidden from the Committee.
- Supplier performance is available only to Administrator and Broker (the Supplier role has no access to evaluations); averages only, no ranking.
- Supplier counts are system-wide for Brokers (supplier listing is not broker-scoped today).
- The Committee has no tender listing of its own in the existing system; its dashboard counts the tenders it is conflict-free assigned to, which evaluation access already exposes.
- A dashboard is several independent read queries, not one database snapshot: while records are being changed, two cards may reflect moments a few milliseconds apart. Each figure is still internally consistent and valid (tested under concurrent writes).
- Lists are capped (5,000 rows, 10 per dashboard list); no PDF export; no caching; charts are simple bars/columns.

## Frontend (Stage 10)

Screens follow the SRS screen list (see `docs/TRACEABILITY.md` for the status of every screen, what is verified and what is not).

- Routes: `/login`, `/register`, `/dashboard`, `/tenders` (+ `/new`, `/[id]`, `/[id]/edit`, `/[id]/bid`, `/[id]/bids`, `/[id]/committee`, `/[id]/evaluation`, `/[id]/analysis`), `/bids`, `/bids/[id]`, `/suppliers`, `/suppliers/me`, `/suppliers/[id]`, `/awards`, `/awards/[id]`, `/authority`, `/contracts`, `/contracts/new`, `/contracts/[id]`, `/reports`, `/documents`, `/notifications`.
- Same pattern as earlier stages: pure helper modules (`*View.ts`), thin screens that only call the existing `/api` routes through `src/presentation/shell/apiClient.ts`, inline styles, no new library. Pages never touch the database or use cases.
- Navigation (`shell/navigation.ts`) decides which links to show per role. It is a convenience only: every API call and every page load is authorized by the server, and a refused call shows "not available to you".
- Consequential actions (publish, close, cancel, delete, withdraw, verify, contract status, milestone steps, award decisions, authority revoke, completing an evaluation) use a confirmation dialog; submit buttons disable while a request is running.
- Not built because no backend exists: user management and role management screens (SRS "User Management"). Registration creates a Pending supplier account; there is no screen or API to approve it.
- Tests: `tests/unit/frontend-stage10.test.ts` (mocked: helpers, static markup, fake fetch), `tests/unit/analytics-api-security.test.ts` (real routes, in-memory repositories), and a browser smoke suite in `tests/e2e/` (real Next server, real MongoDB, Playwright; run by hand: build, `next start` with a scratch `MONGODB_DB_NAME`, `node tests/e2e/fixtures.cjs`, then the smoke scripts).

## Frontend completion (Stage 10.1)

Adds user management (`/users`, `/roles`; Administrator only), the committee assignment list, contract amendment and supplier performance panels, reevaluation and decision history on the award page. Policy decisions: no role change for existing accounts, no self-change or Administrator-account change, committee read access limited to an Active, conflict-free assignment. See `docs/TRACEABILITY.md` for status, test evidence and known limits. Browser drivers live in `tests/e2e/` (`run-all.sh`, `responsive.cjs`, `journey-admin-security.cjs`); they need a built server and a scratch database and are not run by `vitest`.

## Demo mode and user testing (Stage 10.2)

Normal development (`npm run dev`) uses your normal database. **Demo mode** is a separate, isolated MongoDB database filled with synthetic data for manual testing:

```
npm run demo:seed                                   # seed an empty demo database
npm run demo:dev                                    # app in demo mode on http://localhost:3100 (yellow DEMO MODE banner)
npm run demo:reset -- --confirm-reset=<demo db>     # drop only the demo database's collections and seed again
```

It needs `MONGODB_DEMO_URI`, `MONGODB_DEMO_DB_NAME` (`procurement_demo` or `procurement_demo_<suffix>`) and `DEMO_SEED_PASSWORD` (12+ characters), see `.env.demo.example`. It refuses production, non-demo database names, the normal database and non-local hosts. Accounts and test scenarios: `docs/USER_TESTING_GUIDE.md`. Details: `docs/STAGE10_2_UI_AND_DEMO.md`.

## AI follow-up questions (Stage 12)

Reviewers can ask follow-up questions about a completed AI analysis. `npm run ai:smoke` checks a real llama-server. The adapter has not yet been run against a real llama-server in the build environment: see [docs/AI_LLAMA_SERVER.md](docs/AI_LLAMA_SERVER.md).

## Grounded assistant, saved history and richer analyses (Stage 27)

The assistant now answers from a hand-written playbook of the real pages, buttons, preconditions and status changes for the caller's role, plus the caller's own work inbox, unread notifications, pending awards, assignments, evaluation progress, overdue milestones, delay risk and price insights. Answers can include clickable next steps whose links must match an internal allow-list, and blockers. Decision-support analyses start from deterministic facts (price comparison, median/spread, budget comparison, per-bid review checklist and criterion checks) before the model adds observations.

Each assistant turn is saved for its owner for 90 days and can be rated or cleared; administrators see counts only. Endpoints: `GET`/`DELETE /api/assistant/history`, `POST /api/assistant/feedback`, `GET /api/assistant/feedback/summary`. The AI stays advisory and cannot score, rank, approve or award. Full behaviour, safety rules and limits: [docs/STAGE27_AI_ASSISTANT_GROUNDING.md](docs/STAGE27_AI_ASSISTANT_GROUNDING.md). Amharic translation: [docs/AI_AMHARIC_TRANSLATION.md](docs/AI_AMHARIC_TRANSLATION.md).

## Audit trail (Stage 13)

Administrators can review an append-only audit log at `/audit`. See [docs/AUDIT_TRAIL.md](docs/AUDIT_TRAIL.md) for what is recorded, how it is wired and its limits.

## Security hardening (Stage 11)

Password change and Administrator reset, sign-in lockout, security headers, and Administrator edit of name/e-mail. See [docs/STAGE11_SECURITY_HARDENING.md](docs/STAGE11_SECURITY_HARDENING.md) for behaviour and limits.

## Visual theme (Stage 15)

Ethiopian-inspired look, front page and refreshed analysis screens, in CSS only. See [docs/STAGE15_ETHIOPIAN_THEME.md](docs/STAGE15_ETHIOPIAN_THEME.md).

## Testing, CI and backups (Stage 14)

`npm run verify` (typecheck, lint, tests), `npm run test:e2e` (browser tests on the demo database), `npm run backup:db` and `npm run backup:restore`. For deployment, configuration, backup/recovery and production-readiness status see `docs/STAGE26_DEPLOYMENT_READINESS.md` (all variables are listed in `.env.example`). See `docs/TESTING_AND_CI.md`, `docs/OPERATIONS_BACKUP.md` and the single status table `docs/TRACEABILITY.md`.

## Architecture

Clean Architecture with inward dependencies (see `docs/architecture/STRUCTURE.md`).

```
Frameworks & Drivers   src/app, src/infrastructure, src/presentation
Interface Adapters     src/controllers, src/repositories, src/services
Use Cases              src/usecases, src/interfaces
Entities               src/entities (+ src/shared pure helpers)
```

Rules are enforced by `eslint.config.mjs` and `tests/architecture/dependency-rule.test.ts`. `src/infrastructure/container.ts` is the only composition root; `src/app/api` handlers stay thin and call controllers.
