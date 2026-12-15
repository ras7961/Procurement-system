System Documentation: AI-Assisted Broker-Centric Procurement System
Dec 6, 2026 · @Gugo
A Next.js and MongoDB web system in which a procurement broker runs public tenders for an organisation, suppliers bid, an evaluation committee scores the bids, and an authorised person decides the award. A local AI assistant advises and never decides.
What the system is for
A public organisation (a ministry, an agency, a university) must buy goods, works and services openly and fairly. This system moves that purchase from a paper process to a controlled digital one, from the request to buy through to the signed contract and the supplier's performance record.
• Broker-centric: a Procurement Broker runs the tender on the organisation's behalf. The broker publishes it, receives bids, and administers the resulting contract.
• Evaluation: a committee of at least three conflict-free members scores every bid independently, first technically and then financially. The system computes the ranking from those scores.
• Human decision: a person with assigned authority, who is not the tender's own broker, approves or rejects the award and must write a justification.
• AI as an adviser: a local language model can summarise, compare and flag problems. It never approves, ranks as final, or awards.
• Traceability: every sign-in, change and refused action is written to an audit trail.
Technology: Next.js 16 and React 19 for both the web pages and the API, MongoDB for storage, a local llama.cpp llama-server for AI, written in TypeScript. There is no cloud AI and no separate backend service.
Roles and what each may do
There are four roles. A role is fixed per account, and the permission table lives in RolePermissionMatrix.ts. A "restricted" permission applies only to the user's own or assigned records.
Role
Main work
Cannot
Administrator
Creates and approves user accounts, verifies suppliers, assigns award authority per tender, reads the audit trail
Score evaluations, submit bids, approve an award without assigned authority
Procurement Broker
Creates, edits, publishes and closes its own tenders, sets the evaluation method, assigns evaluators, creates and administers contracts, milestones and supplier performance
Read bids before closing, edit committee scores, approve the award of its own tender
Supplier
Keeps its own profile, submits, uploads to and withdraws its own bid, tracks bids, delivers contract milestones
See other suppliers' data, see Draft tenders or Draft contracts, verify itself
Evaluation Committee
Declares conflicts, scores the bids of assigned tenders, completes evaluations, submits the evaluation report
See unassigned tenders, see other members' scores before everyone has finished, approve an award
Self-registration always creates a Pending Supplier account. It cannot sign in until an Administrator approves it. No role can be chosen at registration.
Architecture
The system follows Clean Architecture. A use case never imports MongoDB, Next.js, React or the AI client. It calls an interface, and the composition root (container.ts) hands it the real implementation at start-up. This keeps the business rules testable and lets the database or the AI model be replaced without touching them. A test in tests/architecture reads every import and fails the build if a layer reaches the wrong way.
Code structure
One repository, one Next.js application. Everything is under src/. File counts are from the stage-25-end-to-end-testing branch.
Folder
Layer
What lives there
Files
src/app
Framework
Next.js pages and 95 API route handlers, each a few lines that call one controller
138
src/presentation
UI
React screens per module: tenders, bids, evaluation, committee, awards, contracts, reports, assistant chat, audit
61
src/controllers
Interface adapter
One controller per module plus request schemas (zod), the sign-in check and the authorization guard
46
src/usecases
Application
Business operations, one folder per module (tender, bid, evaluation, award, contract, performance, reporting, ai, assistant, audit and others)
92
src/entities
Domain
Tender, Bid, Evaluation, Award, Contract, Supplier and the other business objects, status rules, domain exceptions
52
src/interfaces
Ports
Contracts the use cases depend on: repositories, AI service, token, password, storage, notifications
50
src/repositories
Interface adapter
27 MongoDB repository files (29 collections) and the mappers between documents and entities
41
src/services
Interface adapter
Argon2 passwords, JWT tokens, PDF contract renderer, PDF text extractor, award-authority policies
15
src/infrastructure
Frameworks
Environment configuration, MongoDB connection, llama-server adapter, logging, composition root container.ts
22
src/shared
Shared
Plain types, constants and small helpers such as secret redaction
5
Outside src/:
• tests/ holds unit, integration, architecture, security, live-model and browser tests.
• scripts/ holds the demo seed and demo launcher.
• docs/ holds the stage reports and guides.
• storage/ holds uploaded documents on disk.
Procurement workflow
Status changes are enforced in the entities: a tender goes Draft, Published, Closed, Awarded, and can be Cancelled before it closes. A contract goes Draft, Active, then Completed, or Suspended and Terminated. Closing happens only at the deadline, either when the broker closes the tender after it, or automatically by the in-process job (checked every 60 seconds by default). A bid on a closed tender is refused.
Three rules protect the process:
• Sealed bids. Until the tender is closed, no role can read bid contents. After closing, a committee member reads a bid only once assigned and after declaring no conflict of interest.
• Independent scoring. Each member scores alone. A member sees only their own scores until everyone has finished, and no one can edit a completed evaluation.
• Separation of duties. The award is approved by a person whom the administrator has assigned for that tender, and who is not its broker. The decision needs a written justification and can be made once.
How one request travels
Example: a supplier submits a bid with POST /api/bids.

1.  The browser form in src/presentation/bids calls fetch. The session cookie is HttpOnly and travels with it.
2.  The route handler src/app/api/bids/route.ts has no logic. It calls getContainer().bidController.submitBid(request).
3.  The controller (BidController) checks the Origin header (CSRF guard) and reads the session through SessionAuthenticator. A missing or invalid session ends here with 401.
4.  The controller validates the request body with a strict zod schema. Unknown fields are refused.
5.  AuthorizationGuard asks the authorization use case whether this role holds the needed permission. If not, the answer is 403.
6.  BidSubmissionUseCase applies the business rules: the tender is Published and before its deadline, the supplier is the profile linked to the signed-in user (never taken from the client), and that supplier has no earlier bid on the tender, even a withdrawn one. It works only through repository interfaces.
7.  MongoBidRepository stores the document in the bids collection and maps it back to an entity.
8.  The controller returns a standard JSON response. An audit wrapper records the action, the actor and the outcome without delaying the response, and the session is renewed when it is in use.
    The same path is used by every module. Only the controller, use case and repository change.
    Data and storage
    The database is MongoDB with 29 collections. Only the repository classes in src/repositories talk to it, through the one connection in src/infrastructure/database.
    Area
    Collections
    Identity and access
    users, roles, credential_states, login_attempts, revoked_tokens
    Requests and tenders
    procurementRequests, tenders
    Suppliers and bids
    suppliers, supplierAffiliations, bids, documents
    Evaluation
    committeeAssignments, evaluationSetups, evaluations, complianceReviews, deliberationRecords, reevaluations, evaluationReports
    Award
    awardApprovalAuthorities, awardDecisions, awards
    Contracts
    contracts, contractAmendments, contractMilestones, supplierPerformance
    AI
    aiAnalyses
    Cross-cutting
    audit_events, notifications, workflow_events
    Conventions:
    • The application creates ids as strings and stores them in \_id. Dates are stored as BSON dates.
    • Repositories map documents to entities and back. MongoDB types never leave src/repositories.
    • Unique indexes enforce rules that must hold under concurrent requests, for example one email per user (case-insensitive) and one bid per supplier per tender.
    • The award decision repository uses a MongoDB transaction, which needs a replica set. The sign-in throttle (login_attempts) and revoked sessions (revoked_tokens) are also stored in the database, so they survive a restart.
    • Uploaded files are written to the storage/documents folder on disk through DocumentStorageInterface (LocalDocumentStorage). The database holds only their metadata. Files are checked for type and size, and are served only to users who may see the owning record.
    • Background work runs in-process: automatic tender closing and notification delivery (every 60 seconds by default, switchable with IN_PROCESS_JOBS), and an optional award-reconciliation worker.
    Security model
    Concern
    How it is handled
    Passwords
    Hashed with Argon2. Never returned, never logged. A weak password is refused.
    Sessions
    A signed JWT (HS256) in an HttpOnly, SameSite=Lax cookie, Secure in production. Idle timeout 1 hour, renewed by activity. Absolute limit 8 hours. Logout revokes the token.
    Sign-in
    A wrong password and an unknown user give the same answer. Repeated failures are throttled with HTTP 429. Pending, suspended and inactive accounts cannot sign in.
    Cross-site requests
    Every state-changing request must carry the application's own Origin.
    Input
    Controllers validate every body with strict schemas. Unknown, client-supplied identity, role or status fields are refused. Malformed ids give a clean 4xx.
    Access
    Authentication in the controller, then a permission check against the role matrix, then record-level scope in the use case: own records for suppliers, assigned tenders for committee members.
    Sealed bids
    No bid content is readable before the tender closes. After closing, bids are readable by the administrator, by the tender's own broker, and by assigned committee members. A supplier only ever sees its own bid.
    Award authority
    A person assigned by the administrator for one tender, never its own broker, with a justification.
    Audit trail
    Every sign-in, change and refused action is recorded with its actor. Only the administrator can read it. A slow audit store never delays a request.
    Responses and logs
    No password hash, token or secret in any response. Logs redact secrets and hold no bid text. Authenticated responses are marked no-store, with a content security policy and nosniff headers.
    Files
    Type and content are checked, the size is limited, path tricks in file names are refused, and a file is served only to users who may see its record.
    The Stage 25 report lists the checks that exercised each of these rows against the running system.
    AI integration
    The AI runs on the organisation's own machine. The system talks to a local llama.cpp llama-server over HTTP. There is no cloud AI, no API key, and no Ollama in the code.
    Structure. Use cases depend on AIServiceInterface. The single implementation, LlamaServerAIServiceAdapter in src/infrastructure/ai, is the only code that knows about llama-server. It asks for temperature 0 and a JSON-shaped answer, applies timeouts and a size cap, and can be swapped for another model without changing a use case.
    Two features use it:
    • Decision-support analyses (AIDecisionSupportUseCase): four types: Document Analysis, Bid Comparison, Compliance Check and Risk Assessment. Findings are marked as either an extracted fact or an AI observation. The system itself adds specific facts first (price comparison, median/spread, budget comparison, per-bid review checklist and criterion-keyword checks), capped at 25, alongside at most 35 model observations (60 findings in total). Each result is stored in aiAnalyses, labelled as a recommendation, and shown to staff who are entitled to the tender.
    • The assistant chat (AssistantUseCase): a chat page that answers questions about the user's own role and records. It is grounded in a hand-written playbook of the real pages, buttons, preconditions and status changes for the caller's role, plus the caller's own inbox, unread notifications, pending awards, assignments, evaluation progress, overdue milestones, delay risk and price insights. Answers may include clickable next steps whose links are checked against an internal allow-list, and blockers. The browser sends the last 6 messages, and the server treats them as untrusted context, never as evidence. Each turn is saved for its owner for 90 days (clearable by the owner, rateable, removed by a TTL index); administrators see aggregate counts only. Saved turns do not retrain the model or change prompts.
    Guardrails:
    • The AI has no role and no permission. Nothing in the award or evaluation code accepts an AI result as a decision.
    • Output is validated before it is shown. Answers that name a winner or claim an award are rejected.
    • The assistant builds its evidence from records the signed-in user may see. Other suppliers' prices are never placed in the prompt. A model cannot send the user to an invented or external link: only allow-listed internal routes survive.
    • Assistant history is per user: the session decides the owner, only the owner can read, rate or clear it, and the administrator's feedback summary contains counts, never a user, question or answer.
    • Prompts are sized against the model's context before sending. A request that would not fit gets a clear AI_CONTEXT_TOO_LARGE error, not a silently shortened prompt.
    • /api/health reports the AI as available, unavailable or not_configured. It never changes the overall status, so the rest of the system keeps working when the model is down.
    Settings (environment): LLAMA_SERVER_URL, LLAMA_MODEL_NAME, LLAMA_SERVER_TIMEOUT_MS, AI_ENABLED, AI_MAX_OUTPUT_TOKENS, AI_HEALTH_TIMEOUT_MS, LLAMA_CONTEXT_TOKENS, AI_TRANSLATION_MAX_OUTPUT_TOKENS, AI_TRANSLATION_TIMEOUT_MS.
    Validation status. The plumbing and the guardrails are tested with a stand-in model that always answers one fixed sentence. No real language model has been validated yet, so answer quality, Amharic quality and speed are unknown. The Stage 24 kit is the way to measure them on a real model. Until it has been run, the AI must not be described as production-ready.
    Testing, quality and running the system
    Tests are in tests/. The architecture test reads every import and fails if a layer depends on one it must not.
    Kind
    Where
    Scale
    Unit
    tests/unit
    109 files
    Integration, with real MongoDB
    tests/integration
    27 files
    Architecture (layer rules)
    tests/architecture
    1 file
    Live model (opt-in, skipped without a model)
    tests/live
    1 file
    Browser (Chromium)
    tests/playwright
    9 spec files, 62 tests
    Full lifecycle over HTTP
    tests/e2e/stage25-lifecycle.cjs
    296 checks, run by hand
    Real-model validation kit
    tests/e2e/stage24-real-model.cjs
    run by hand with a real model
    Latest recorded results (Stage 25): type-check and lint clean, 2698 Vitest tests passed with 21 skipped, 62 of 62 browser tests passed on a freshly seeded database, production build succeeded. All AI results came from the stand-in model.
    Run it:
9.  Install dependencies with npm install. Start MongoDB.
10. Set MONGODB_URI, MONGODB_DB_NAME, JWT_SECRET (32 or more random characters) and APP_ORIGIN. Add LLAMA_SERVER_URL for AI.
11. Create the four roles with npm run seed:roles.
12. Start with npm run dev, or npm run build then npm run start.
    Demo mode uses a separate database whose name contains "demo". npm run demo:seed creates 15 synthetic users and 11 tenders, and npm run demo:dev serves them on port 3100. Accounts are <name>@demo.test with the password you set in DEMO_SEED_PASSWORD.
    Checks: npm run verify runs type-check, lint and the tests. npm run test:architecture runs only the layer rules. npm run test:e2e runs the browser suite.
    Current status, limits and open items
    The system has been built and tested through Stage 25 on a local branch. Nothing has been pushed to GitHub, and main is unchanged.
    Open items
    • The real-model validation (Stage 24) has not been run, because no real GGUF model exists on the development machine. The AI therefore cannot be called production-ready.
    • Tests ran on Chromium only. There was no load or performance testing and no screen-reader or colour-contrast testing, so no accessibility-compliance claim is made.
    • The lifecycle script and the Stage 24 kit are manual tools. They are not part of npm test.
    • One existing browser test (stage16.spec.ts) fails on a database that already holds extra approved awards. It passes on a freshly seeded database. Its exact cause was not pinned down.
    • Older README sections still mention Ollama. The code uses llama-server only.
    Where to read more (all in docs/)
    Topic
    File
    Local AI setup
    AI_LLAMA_SERVER.md
    Amharic translation of AI text
    AI_AMHARIC_TRANSLATION.md
    Audit trail
    AUDIT_TRAIL.md
    Requirement traceability
    TRACEABILITY.md
    Demo accounts and walkthrough
    USER_TESTING_GUIDE.md
    Test and CI approach
    TESTING_AND_CI.md
    Backup and operations
    OPERATIONS_BACKUP.md
    Stage reports 10 to 25
    STAGE\*.md, SYSTEM_AUDIT_STAGE19.md
    The requirements come from the SRS, the architecture from the SDD, and the class design from the ODD. When this document and those three differ, they win.
