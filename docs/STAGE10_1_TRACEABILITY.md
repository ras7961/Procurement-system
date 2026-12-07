# Stage 10.1 — Frontend completion and browser verification

Supersedes the status columns of `STAGE10_TRACEABILITY.md` where they differ. Statuses: Completed / Partially completed / Not implemented / Blocked.

**Test kinds.** *Browser* = real Chromium (Playwright) against a built `next start` server and real MongoDB 8 (replica set), scratch database, scripts in `tests/e2e/`. *Real-Mongo* = vitest suites against real MongoDB. *In-memory* = route/use-case tests over in-memory repositories. *Unit* = pure helpers / static markup. Browser scripts are manual drivers (`tests/e2e/run-all.sh`, `responsive.cjs`, `journey-admin-security.cjs`); they are not part of `vitest`.

## Gaps found and how they were closed

| # | Gap | Resolution |
|---|---|---|
| G1 | No user or role management API or screen (SRS screen 15) | `UserManagementUseCase`, `UserManagementController`, `/api/users` (GET, POST), `/api/users/[id]/status` (PATCH), `/api/roles` (GET), `/users`, `/roles` screens |
| G2 | Committee "Assigned tenders" refused by the server (no endpoint listed a member's own assignments) | `GET /api/committee/assignments` (`evaluation:read`, own active assignments only), `findByEvaluatorId` on the repository; Committee tender list screen |
| G3 | A committee member could not read the tender they were assigned to (old "assignment not modelled" rule) | `TenderManagementUseCase.getTender` allows a **read-only** view for an Active, conflict-free assignment; lists/changes still refused. Optional constructor dependency, so default behaviour is unchanged |
| G4 | Committee screen called the Admin/Broker-only committee list | Committee members read only their own record via the new endpoint; other members' records stay hidden |
| G5 | No contract amendment UI | `AmendmentsPanel` (history with before/after, form, validation) on the contract page |
| G6 | No supplier performance entry UI | `PerformancePanel` (create, edit, complete with confirmation; four 0–100 human scores; overall = mean on completion) |
| G7 | No reevaluation UI / history | `ReevaluationPanel` on the award page (start for Committee on a returned award, rounds, replacement-report link state, report version history) |
| G8 | Award decision history not displayed | Decision history table on the award page |
| G9 | Long values overflowed the 375px layout (definition lists) | `minmax(0,1fr)` + `overflowWrap` on all `dl` grids |

## Decisions (policy choices, not silent changes)

1. **No role change for existing accounts.** It would orphan supplier profiles and bids. Accounts are created with a role; status is managed.
2. **No self-change and no change of Administrator accounts** through the status endpoint.
3. **Committee read access (G3)** is narrow: one tender, Active assignment, no declared conflict.
4. **Awards are never created from the UI.** The backend prepares an award when an evaluation report is submitted; humans decide it. There is no "create award" API, so none was invented.
5. No new roles or permissions were added (`user:manage`, `role:manage`, `evaluation:read`, `evaluation:manage` already existed).

## Screen status

| SRS item | Actor | Route(s) | Frontend | API | Browser | Responsive (375/768/1280) | Outstanding |
|---|---|---|---|---|---|---|---|
| Login / Sign up (Fig 23, 24) | All | /login, /register | Completed | Completed | Completed (earlier + every journey) | Pass | No password reset (no API) |
| Admin dashboard + User Management | Administrator | /dashboard, /users, /roles | Completed | Completed | Completed (list, filter, approve with confirmation, create, own/Admin protection, roles read-only) | Pass | No edit-user / role-change (decision 1) |
| Broker dashboard (Fig 25) | Broker | /dashboard | Completed | Completed | Completed | Pass | — |
| Supplier dashboard | Supplier | /dashboard | Completed | Completed | Loads; scoped contract/awards APIs checked | Pass | — |
| Committee dashboard | Committee | /dashboard, /tenders | Completed | Completed (G2, G3) | Completed | Pass | Counts shown only for own assignments |
| Tender list / create / edit / details (Fig 26) | Broker, others read | /tenders*, /tenders/new, /tenders/[id]/edit | Completed | Completed | Completed (earlier stage) | Pass | Early closure not available through the API |
| Bid submission (Fig 27) | Supplier | /tenders/[id]/bid, /bids | Completed | Completed | Completed (earlier stage) | Pass | — |
| Bid evaluation (Fig 28) | Committee | /tenders/[id]/evaluation, /committee | Completed | Completed | Completed: declaration, start, score validation, save progress, complete with confirmation, ranking, report submit | Pass | Three conflict-free members are required; members 2 and 3 were scored through the API in the test |
| AI-assisted analysis (Fig 29) | Broker, Committee | /tenders/[id]/analysis | Completed (loading / error / empty / sources) | Completed | **Not run against Ollama** (not installed in this environment); page renders in the responsive run | Pass (page layout only) | AI workflow itself unverified end to end here |
| Award approval | Authorised approver | /awards, /awards/[id] | Completed | Completed | Completed: committee sees no decision buttons; buttons disabled until justification; approve with confirmation; decision history | Pass | Reject path covered by in-memory tests only; Return path in browser |
| Reevaluation | Committee | /awards/[id] | Completed | Completed | Completed: return, start, round listing, report versions; non-committee roles have no action | Pass | Replacement report submission after reevaluation not driven in the browser |
| Contract management (Fig 30) | Broker | /contracts, /contracts/new, /contracts/[id] | Completed | Completed | Completed: create from approved award, validation, activate, milestone | Pass | Complete/terminate/suspend not driven end to end (dialog fit checked) |
| Contract amendments | Broker/Admin | /contracts/[id] | Completed | Completed | Completed (validation, record, history before/after) | Pass | Only Active/Suspended contracts accept amendments |
| Supplier performance | Broker/Admin | /contracts/[id] | Completed | Completed | Completed (range validation, save, complete, overall = 75) | Pass | Supplier-facing view intentionally hidden |
| Reports & analytics | Broker, Administrator | /reports | Completed | Completed | Loads for Admin/Committee in responsive run | Pass | — |
| Notifications / Documents | All | /notifications, embedded | Completed | Completed | Loads | Pass | — |

## Cross-role security (real browser)

Broker, Supplier and Committee: no Users link; `/users` shows no accounts; `GET /api/users`, `GET /api/roles`, `PATCH /api/users/x/status`, `GET /api/authority-assignments` all 403. A state-changing call from a foreign `Origin` is refused (403) even with a valid Administrator session. Suppliers see only their own contract, committee members only their own assignments.

## Results

- Browser journeys (committee → award → contract → amendment → performance → reevaluation): **43/43** checks pass. Admin + security journey: **21/21**. Responsive: **120/120** (5 role contexts × pages × 3 widths, plus the confirmation dialog fit), checking horizontal overflow and any element outside the viewport that is not in a horizontally scrollable container. Chromium only; Firefox/WebKit not run.
- vitest: 100 files passed (2,171 tests) plus 6 files gated on `MONGODB_TEST_URI`, run separately against real MongoDB: 169 passed, 1 intentional skip. tsc, ESLint, `next build` clean.

## Known issues / limits

- Tables stay wide at 375px and scroll horizontally inside their container (e.g. user actions column); the page itself does not overflow.
- The SRS mock-up figures (23–30) are images; their content could not be read from the project copy of the SRS (text only). The comparison is against the 3.2 screen list and 3.4 titles. Visual fidelity to the figures is **not** verified.
- Ollama was unavailable: no AI analysis was generated in the browser.
- Test scaffolding moved one tender deadline into the past directly in the scratch database, because the API offers no early closure. Award authority administration needs `AWARD_AUTHORITY_ADMIN_USER_IDS` naming a different person from the approver (existing Stage 6 rule).
