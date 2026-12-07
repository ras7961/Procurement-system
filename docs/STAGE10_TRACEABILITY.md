# Stage 10 — SRS screen traceability

Source: SRS section 3.2 "Screen List" (16 screens) and 3.4 "Key Screen Descriptions / Mock-ups" (8 mock-ups: Figures 23–30).
**Limitation of this audit:** in section 3.4 the mock-ups are images; only their titles were readable. Screen structure therefore follows the 3.2 purposes, the use cases (UC-01..UC-10) and the existing APIs, not pixel-level mock-ups. Compare with Figures 23–30 visually before sign-off.

Status: Completed / Partially completed / Not implemented / Blocked.
Testing: **E2E** = real browser, real Next server, real MongoDB (replica set); **Unit** = mocked helpers/static markup; **Route** = real routes over in-memory repositories.

| # | SRS screen | Actor | Route | Status | Backend integration | Testing | Outstanding |
|---|---|---|---|---|---|---|---|
| 1 | Login (Fig 23) | All | /login | Completed | POST /api/auth/login, cookie session | E2E (wrong password, success, sign-out), Unit | No "forgot password" (no API) |
| 1b | Sign up (Fig 24) | Supplier | /register | Completed | POST /api/auth/register (always Pending Supplier) | Unit; E2E fixtures register through the API | Account approval needs an admin screen (see #15) |
| 2 | Administrator Dashboard | Administrator | /dashboard | Partially completed | /api/dashboard (analytics) | E2E (loads), Route | "User Management" part blocked (#15) |
| 3 | Procurement Broker Dashboard (Fig 25) | Broker | /dashboard | Completed | /api/dashboard | E2E, Route, Mongo | — |
| 4 | Supplier Dashboard | Supplier | /dashboard | Completed | /api/dashboard (own scope) | Route, Mongo | Not opened in the browser run |
| 5 | Evaluation Committee Dashboard | Committee | /dashboard | Partially completed | /api/dashboard (assigned, non-conflicted scope) | Route, Mongo | Not opened in a browser run; no committee user in E2E fixtures |
| 6 | Tender List / Management | Broker (Admin, Supplier, Committee read) | /tenders | Completed | GET /api/tenders (status, category, paging) | E2E, Unit | Text search narrows the current page only (no server text search) |
| 7 | Create / Edit Tender (Fig 26) | Broker | /tenders/new, /tenders/[id]/edit | Completed | POST/PATCH /api/tenders; publish/close/cancel/delete with confirmation | E2E (create, validation, publish), Unit | Edit path not exercised in E2E |
| 8 | Tender Details | Supplier, Broker, Committee | /tenders/[id] | Completed | GET /api/tenders/[id], documents panel | E2E | — |
| 9 | Bid Submission (Fig 27) | Supplier | /tenders/[id]/bid, /bids, /bids/[id] | Completed | POST /api/bids, withdraw, document upload | E2E (submit, upload, list) | Withdraw not exercised in E2E |
| 10 | Bid Evaluation (Fig 28) | Committee | /tenders/[id]/evaluation | Partially completed | evaluations create/score/complete, results, report, methodology, committee + declaration | Unit only | Never run in a browser or against the API from the UI; reevaluation round UI not built |
| 11 | AI-Assisted Analysis (Fig 29) | Broker, Committee | /tenders/[id]/analysis | Partially completed | GET/POST ai-analyses | Unit only | Needs Ollama; not run; no follow-up question flow |
| 12 | Supplier Profile / Management | Supplier, Broker | /suppliers/me, /suppliers, /suppliers/[id] | Completed | /api/suppliers*, verification, performance | E2E (create, verify, refusal) | Performance record entry UI not built (read only) |
| 13 | Contract Management (Fig 30) | Broker | /contracts, /contracts/[id], /contracts/new | Partially completed | contracts, status, milestones, progress, documents | Unit only | Not run in a browser; amendments and performance-record entry UI not built |
| 14 | Reports & Analytics | Broker, Administrator | /reports | Completed (Stage 9/9.1) | /api/reports*, CSV | Route, Mongo, Unit | — |
| 15 | User Management | Administrator | — | **Blocked** | **No user or role management API exists** (only register/login/me/logout) | — | Needs a backend stage; not invented here |
| — | Award approval / authority (SRS-adjacent) | Admin, approvers | /awards, /awards/[id], /authority | Partially completed | awards decisions, authority-assignments | E2E (admin pages render, empty states) | Decision flow not run end to end; award creation UI not built |
| — | Notifications | All | header bell, /notifications | Completed (earlier stage) | /api/notifications | earlier suites | — |
| — | Documents | All | embedded panels, /documents | Completed (earlier stages) | /api/documents* | E2E (bid upload), earlier suites | Embedded variant added |
