# Stage 19 — Comprehensive System Audit (read-only)

Branch `stage-19-system-audit` (from `stage-18-workflow-expansion`). Audit date 2026-12-02.
No product code was changed. No feature was implemented. Nothing was pushed.

## 1. Executive summary

The system is functionally broad and, on the evidence gathered, in good working order. Every SRS functional area has an implementation. Static checks and the automated suite are clean. The main weaknesses are not missing features but **unproven operations** (a real llama-server was never run; CI never ran on GitHub; no deployment packaging), **thin browser coverage for Stage 12–18 features**, **one newly disclosed critical dependency advisory**, and a few **usability/product gaps** (15-minute session, no e-mail, no per-IP rate limiting, no malware scan).

## 2. What was actually executed (evidence)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npm run lint` | exit 0 |
| `npm run build` (production) | exit 0 (re-run today) |
| `npx vitest run` incl. real MongoDB suites (standalone 27118 + replica set 27111) | 132 files, **2602 passed, 3 skipped, 0 failed** |
| `npm audit --omit=dev` | **1 critical**: `cross-spawn` 7.0.0–7.0.6 (GHSA-ghv9-86vm-4v8m, Windows batch-file command injection) via `argon2`→`cross-env` and `eslint`. Fix available (`npm audit fix`). |
| Dynamic unauthenticated sweep of the running demo server, every method of every API route (125 pairs) | 118 × 401; only `/api/health`, `/api/public/*`, `/api/auth/*` answered otherwise (as designed) |
| Role spot checks (admin, broker, supplier, committee) on users, audit, authority assignments, reports, awards, tenders, contracts, suppliers | Matches the intended RBAC (e.g. users/audit/authority admin-only; supplier gets 403 on suppliers/awards; committee 403 on tenders/contracts) |
| Sealed-bid spot check on a Published tender | Admin: refused (invalid status); broker not owning: not found; committee: refused; supplier: only its own (empty) list |
| Public endpoints content | Statistics are aggregates only; public tender list exposes published/closed tender data and award summary, no bids |

Not executed in this audit: Playwright browser suites (not re-run), any real llama-server run, GitHub CI.

## 3. Inventory

63 commits on the branch; 481 TS/TSX source files; 95 API route files (125 method handlers); 40 pages; 132 test files; 8 Playwright specs.
Layers (entities, repositories, usecases, services, controllers, infrastructure, presentation) are enforced by `tests/architecture` import analysis. All controller methods go through `AuthorizationGuard`/session authentication; origin checks on mutations.

## 4. Module-by-module status

| Area | Status | Notes |
|---|---|---|
| Authentication / users / roles | Implemented | Argon2, lockout after 5 failures, HttpOnly cookie session, admin-provisioned accounts, password policy. Session is a fixed 15-min JWT with no renewal (usability defect). |
| Procurement requests / tenders | Implemented | Create/edit/publish/close/cancel, requirements, criteria, auto-close job. |
| Suppliers | Implemented | Registration, profile, admin review, performance data. Sign-up flow differs from the SRS mockup (decision pending). |
| Bids / documents | Implemented | Sealed-bid enforcement, versioned documents, ZIP inspection, integrity hashes. No malware scan; local disk storage only. |
| Committee / COI | Implemented | Appointment, declarations, progress, collective evaluation, deliberations. |
| Evaluation | Implemented | LowestEvaluatedPrice and WeightedTechnicalFinancial, criteria-based technical score, reevaluation, compliance matrix. |
| AI analysis / assistant | Implemented (unverified live) | Only `LlamaServerAIServiceAdapter` exists behind the AI service interface; no cloud providers; AI advisory only and never awards. **Never exercised against a real llama-server**; tests use fakes. |
| Awards and authority | Implemented | Admin assigns per-tender approver; only an Approved award moves the tender to Awarded; pending awards are visible to the approver only. |
| Contracts / amendments / milestones | Implemented | Supplier start/submit with evidence; broker verifies/approves/rejects; owner broker creates contract. |
| Supplier performance | Implemented | Records and reports. |
| Notifications | Partial | In-app only; no e-mail channel (empty infrastructure). Outbox/worker exists. |
| Reporting / analytics / dashboards | Implemented | 11 reports for admin; role-filtered for others; PDF export incl. Amharic. |
| Audit trail | Implemented | Admin-only viewing. |
| Backup / restore | Implemented | Tested on real MongoDB; operational procedure in `docs/OPERATIONS_BACKUP.md`. |

## 5. RBAC and visibility

No defects found in the sampled paths. Roles are database-driven; Stage 18 added no new permissions and no new roles. Denial for sealed or unauthorised bids collapses to a generic "not found" (deliberate, avoids leaking existence). Approver access is read-only to the tender, results and progress, and excludes the bid list.

## 6. Defects and risks (prioritised)

| # | Severity | Finding |
|---|---|---|
| D1 | High | `cross-spawn` critical advisory in the dependency tree (dev/build tooling path; Windows-only exploitation, but it fails an audit gate). Fix: `npm audit fix`, then rerun tests. |
| D2 | High (operational) | Real llama-server integration never run; prompts, timeouts and output parsing are unproven against a real model. |
| D3 | Medium | Session expires after 15 min with no renewal; users are signed out mid-work. Options: raise TTL (max 3600) or implement sliding renewal. Awaiting user decision. |
| D4 | Medium | No per-IP rate limiting (account lockout only). |
| D5 | Medium | CI workflow (`.github/workflows/ci.yml`) has never run on GitHub. |
| D6 | Medium | No Dockerfile/compose or process supervision; production requires scheduling the award-reconciliation and notification workers (in-process jobs cover tender auto-close and notification delivery only). |
| D7 | Medium | No e-mail notifications. |
| D8 | Low | No malware scanning on uploads; local file storage only. |
| D9 | Low | Stale Ollama text in docs: `USER_TESTING_GUIDE.md` L104, `TRACEABILITY.md` L17/L21, `STAGE10_2_UI_AND_DEMO.md` L23. Code is llama-server only. |
| D10 | Low | Editable methodology form is shown to the approver (server refuses the write). |
| D11 | Low | No copyable user-ID column and no dropdowns on the Award authority page (admin must paste IDs). |

## 7. Test coverage

- Automated: 2602 passing tests; real-MongoDB suites for repositories, documents, backup, analytics, Stage 18; architecture tests; repository-interface test asserting ODD interfaces. No coverage-percentage tool is configured, so coverage is judged by name mapping only.
- Source files never mentioned by any test: use cases `reportDefinitions`, `reevaluationRecovery`, `ZipPackageInspector`, `roleGuides`, `passwordPolicy`, `provisionAccount`, `awardAuthorityAdministration`, `awardAccess`, `ProcurementInsightsUseCase`; many controllers/request parsers (exercised indirectly through API tests); `RandomPasswordGenerator`. Most are covered indirectly; this is a name-based heuristic, not proof.
- Browser: Playwright covers auth, roles, security, committee, audit, responsive, stage16, workflow. Stage 17/18 features are covered only by manual `tests/e2e/*.cjs` scripts. Pages with no browser test referencing them: `/account/password`, `/documents`, `/tenders/[id]/analysis|bid|bids|committee|edit|evaluation`.

## 8. Frontend ↔ backend wiring

Scripted match of UI fetch targets to route files found no dead references. The only route not used by the UI is `/api/health` (operations). No database access from components.

## 9. AI architecture

Compliant: AI behind an interface, local llama-server only, advisory output with human decision, sealed-bid rules respected by the assistant and analysis use cases. Gap: live verification (D2).

## 10. Requirements status matrix

| SRS area | Status |
|---|---|
| User management and security | Implemented (session usability gap D3) |
| Tender management | Implemented |
| Supplier management | Implemented / Partial (sign-up differs from mockup) |
| Bid management and evaluation | Implemented |
| AI decision support | Implemented, **Unverified** with a real model |
| Contract administration | Implemented |
| Reporting and analytics | Implemented |
| Notifications | Partial (no e-mail) |
| Reliability / backup | Implemented |
| Deployment / performance / scalability | Unverified (no load test, no container packaging, CI never ran) |
| UI fidelity to SRS mockups | Unverified |

## 11. Recommended remediation order (not started)

1. D1: `npm audit fix` and re-run the suite.
2. D2: run a real llama-server against the AI flows and record the results honestly.
3. D3: decide TTL vs sliding session.
4. D5/D6: run CI on GitHub when you choose to push; add deployment packaging and scheduled workers.
5. Add Playwright specs for the Stage 17/18 flows and the uncovered pages.
6. D4, D7–D11 as capacity allows.
