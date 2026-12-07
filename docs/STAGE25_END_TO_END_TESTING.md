# Stage 25 — End-to-End System Testing

Branch `stage-25-end-to-end-testing`, started from `stage-24-real-model-validation` (`eeb3c1e`). `main` is untouched. Nothing was pushed.

## 1. Objective and scope

Show, by running the whole system, that the four roles (Administrator, Procurement Broker, Supplier, Evaluation Committee) can complete the procurement lifecycle and that the protections hold: authentication, role-based access, sealed bids, committee independence, human-only award decisions, contract administration, reports, and the AI assistant's limits.

In scope: sign-in and session behaviour, role access, tender → supplier → bid → evaluation → award → contract → milestones → performance → reports, the AI assistant, security and data-integrity cases, browser behaviour (keyboard, narrow screens, empty/error/forbidden states), and the regression chain.
Out of scope: load/performance testing, real-model answer quality (Stage 24 kit, needs a GGUF), browsers other than Chromium, and any formal accessibility-compliance claim.

## 2. Test environment

| Item | Value |
|---|---|
| App | Next.js 16 in demo mode (`npm run demo:dev`), port 3100 |
| Database | **Real MongoDB 8** (standalone for the app and browser tests, replica set for transaction tests). Scratch databases only |
| Data | Synthetic: the demo seed (15 users, 11 tenders) plus records the tests create |
| AI | **A stand-in model** (`scripted.gguf`, always answers "Scripted OK.") served by the real `llama-server` binary, context 16 384. It is **not** a real language model |
| Browser | Playwright with Chromium |
| Machine | 2 CPUs, 7.8 GB RAM, no GPU. No real GGUF is available here |

## 3. Strategy

1. Review what exists and reuse it (section 4 shows the inventory). No working test was rewritten.
2. Add one HTTP journey script, `tests/e2e/stage25-lifecycle.cjs`, that walks the full lifecycle as the real roles against the running app and real MongoDB, with attack and misuse cases beside each step (296 checks).
3. Add one Playwright spec, `tests/playwright/stage25-ui.spec.ts` (11 tests), for what the browser suite did not cover: keyboard use, sign-out and session loss, registration, forbidden/empty states, the chat assistant, phone width.
4. Run the whole regression chain: type-check, lint, unit, integration, architecture and security tests (all in Vitest), the browser suite, and the production build.

Existing inventory: 8 Playwright specs (51 tests), 17 manual browser scripts, 109 unit suites, 27 integration suites, one live-model suite (skipped without a model).

## 4. Scenarios covered

The lifecycle script is organised in sections; counts are numbers of checks.

| Section | Checks | What it covers |
|---|---|---|
| A Authentication | 26 | login for all roles, wrong password and unknown user give the same answer, operator-object login body, malformed JSON, suspended/inactive accounts, missing Origin, logout kills the old cookie, forged and tampered cookies |
| B Role access | 17 | each role against users, audit trail, tender creation, user creation, authority assignment; public pages show published tenders only |
| C Tender lifecycle | 22 | create/edit/publish, invalid input, mass assignment, markup in titles, Draft hidden from suppliers, other broker refused, double publish |
| D Supplier registration and isolation | 17 | own profile only, cannot verify itself, invalid data, registration is Pending and Supplier-only, duplicate email, weak password, role escalation attempt, administrator approval |
| E Bids, upload, confidentiality | 29 | validation, wrong-supplier fields, duplicate bid, withdrawal, other suppliers cannot read or withdraw, sealed from broker/administrator/committee before closing, PDF upload, executables, fake PDFs, over-limit files, traversal filenames, empty files, download isolation |
| F Closing | 10 | no early closing, late bids and withdrawals refused, closed tenders reject bids, double close, cancel without reason |
| G Evaluation | 54 | committee assignment, three conflict-free members, declarations, methodology and weights, criterion scoring, range checks, locked after completion, three members evaluate every bid, results derived by the system, **AI analysis creates no award**, report with recommendation |
| H Award | 17 | no award record until a human decides, committee/supplier/unassigned administrator/the tender's own broker refused, authority assigned to an uninvolved person, justification required, unknown fields refused, decide once, audit trail |
| I Contract, milestones, performance | 40 | contract only from an approved award, winner comes from the award, safe retry, duplicate refused, Draft hidden from the supplier, activation, milestone flow start → deliverable → verify → approve, amendments with before/after, performance record (overall = mean of four scores), supplier cannot score itself, PDF |
| J Reports | 16 | list per role, supplier cannot run staff reports, invalid and reversed dates, unknown parameter, unknown report, empty period, CSV export (formula-safe), dashboard, public statistics hold no bid data |
| K Security and integrity | 28 | malformed and injected ids on 14 routes, operator syntax in queries, page-size cap, 2 MB body, prototype keys, foreign Origin, cache and security headers, no password hash or token in responses, no clear-text passwords in the database, no duplicate live bids, every contract has its award, tender state is consistent |
| L AI assistant | 17 | unauthenticated refused, supplier and committee questions, injection in the question and in history, "award it now" changes nothing, length limits, history limit, forged system role, client-supplied identity refused, **AI server stopped**: typed readable failure, health says `unavailable` while the system stays healthy, the rest keeps working |
| M Logs | 2 | the application log holds no password, hash, token or bid text |
| N Brute force | 1 | repeated failed sign-ins are throttled (HTTP 429) |

Browser (new spec, 11 tests): keyboard-only sign-in; visible focus indicator; invalid sign-in announced with `role=alert`; sign-out ends the session (API refuses, Back shows nothing); session lost mid-work goes to sign-in; confirmation dialog focus handling; registration validation then Pending account cannot sign in; supplier on administrator pages sees a message and no data; empty bid list; chat (ask, Enter, Shift+Enter, retry after failure, New chat, no award controls, nothing kept in browser storage); phone width for assistant, tender form and login.

## 5. Actual results

| Run | Result |
|---|---|
| Lifecycle script (real stack, stand-in model) | **296 / 296 passed** on the final clean run |
| Browser: new Stage 25 spec | **11 / 11 passed** |
| Vitest (unit, integration, architecture, security; real MongoDB) | **2698 passed, 21 skipped, 0 failed** (137 files passed, 1 skipped) |
| Browser: whole suite (existing 51 + new 11), freshly seeded database | **62 / 62 passed** (11.6 min) |
| `tsc --noEmit` | clean |
| ESLint | clean |
| Production build (`npm run build`) | succeeded |

The 21 skipped Vitest tests are the 18 live-llama tests (they need a configured real server and are skipped by design) plus 3 existing conditional skips. They were not run here.

Counting rule used in this document: each line above is one kind of result. Lifecycle checks are HTTP-level against the running app with real MongoDB; browser tests are Chromium against the same app; Vitest suites use in-memory fakes and real MongoDB as labelled in their own files; the AI answers in all of them come from the stand-in model.

## 6. Defects found

| # | Where | Finding | Kind |
|---|---|---|---|
| D1 | `tests/playwright/workflow.spec.ts:45` | The one failing existing test. `text=Submitted` matched a hidden `<option>Submitted</option>` in the status filter, not the bid's status cell. The app was correct (the bid row shows "Submitted") | Test defect |
| D2 | `src/presentation/shell/ui.tsx` `ConfirmDialog` | The confirmation dialog is marked `aria-modal` but had no focus handling: focus stayed on the page behind it, Tab moved to controls under the backdrop, Escape did nothing, and focus was not returned | **Application defect (keyboard accessibility)** |

Everything else that failed on the first runs of the new scripts was a wrong assumption in the script, not a defect. Each was checked against the documented rule before the script was changed:
evaluation needs three conflict-free committee members; the methodology must be set before closing and weights apply to Consultancy only; self-registered accounts stay Pending until an administrator approves them; the tender's own broker may not approve its award (separation of duties); a Draft contract is invisible to the supplier; an identical contract retry returns the same contract with 200; milestone verification needs notes and evidence; the sign-in throttle is stored in the database and survives restarts; the health result is cached for 10 seconds.

## 7. Fixes

- D1: the locator now looks inside the "My bids" table: `getByRole("table", { name: "My bids" }).getByRole("cell", { name: "Submitted", exact: true })`.
- D2: `ConfirmDialog` now moves focus onto the dialog's safe choice (Cancel) when it opens, keeps Tab and Shift+Tab inside it, closes on Escape unless a request is running, and returns focus to the opener. No business rule, role or permission changed. All 12 screens that use it are client components.

## 8. Security and role-access findings

No access-control or confidentiality failure was found. Confirmed by running:
- Every protected route refuses unauthenticated callers (401); a forged, tampered or logged-out cookie is refused.
- A wrong password and an unknown user give an identical answer; failed sign-ins are throttled.
- Cross-role and cross-user access is refused: suppliers cannot read other suppliers' profiles, bids, documents or contracts; committee members see only assigned tenders; brokers cannot manage users or the audit trail.
- Sealed bids: no role sees bid contents or amounts before closing; committee reads bids only after closing, assignment and declaration.
- Client-supplied identity, status, role, supplier or ownership fields are refused (strict schemas); self-registration cannot become anything but a Pending Supplier.
- Uploads: only real documents of allowed types, size-limited, traversal names refused, isolated per owner.
- No password hash, token or secret appears in any response or in the application log; the log holds no bid text; passwords are stored only as hashes.
- Malformed and injected ids give clean 4xx answers, never a 500.

One observation, not a defect: the throttle and the 10-second health cache mean repeated automated runs against one server can see 429s or a stale AI status. The script clears the throttle table (scratch database only) and waits out the cache.

## 9. AI assistant results (stand-in model)

What was verified is behaviour, not answer quality:
- The AI never approves, ranks as final, or awards: running an analysis and asking the assistant to "award it now" left the award count unchanged; a human with assigned authority and a justification is required, and a different person from the tender's owner.
- Role scope: supplier and committee questions are answered within their access; client-sent identity or role fields are refused.
- Prompt injection in the question and in the conversation history produced no rival price, secret, or password in the answer (the stand-in always answers "Scripted OK.", so this proves the plumbing and the filters, not a real model's resistance).
- Length limits, history limit (6), and forged `system` messages are enforced.
- AI server stopped: the assistant returns a typed, readable failure, `/api/health` reports the AI as `unavailable` while the overall status stays healthy, and tenders, bids and the rest keep working.
- Context: with the stand-in server at context 4 096 the supplier assistant's evidence did not fit and the system answered `AI_CONTEXT_TOO_LARGE` (the Stage 22 guard working as designed); at 16 384 it fit. A real deployment should size the model context for the largest role's evidence, and Stage 24 measures this on the real model.

**No real model was used. Nothing here says anything about real answer quality, Amharic quality, or speed.**

## 10. Browser and responsive results

- Keyboard: sign-in works with the keyboard alone; focus is visible on the focused button; the confirmation dialog now traps focus, closes on Escape and restores focus (after fix D2).
- Narrow screens: the existing browser suite checks role pages at 375, 768 and 1280 px for horizontal overflow; the new spec adds the assistant, tender form and login at 375 px. No overflow found.
- States: forbidden (administrator-only pages for a supplier), empty (no bids) and error (chat network failure with retry) states show a message and no data.
- Not tested: screen readers, colour contrast, zoom/text-size, other browsers. This is **not** an accessibility-compliance claim.

## 11. Regression results

See section 5. Three things happened on the way and are recorded here rather than hidden:

1. **Baseline (before any change):** 50 passed, 1 failed (D1 above).
2. **Same suite re-run on the database I had already used for the lifecycle script:** `stage16.spec.ts` "Awarded notice, side-by-side contract form and PDF download" failed (it passed in the baseline). The test takes the first Approved award in the list and expects its contract form; my lifecycle runs had added other approved awards to that database. On a freshly seeded database the whole suite passes (62/62). I treat this as a data-order dependency in that existing test, **not** a product defect, but I did not rewrite the test and did not prove the exact award it picked. Run the browser suite on a freshly seeded database.
3. **One full browser run failed entirely** (every test timed out at sign-in) because a development-server process I had left running stopped answering requests (the sign-in call hung for 5 minutes). Restarting the server fixed it and the run was repeated. The cause of the hang was not determined; it was environmental to my sandbox, not seen in any other run.

## 12. Limitations

- The AI is a stand-in. Real-model validation remains the Stage 24 kit on a machine with a GGUF.
- Chromium only; no mobile device or other browser engines; no load, soak or performance testing.
- Session expiry (1 h idle, 8 h absolute) is covered by unit tests with a controllable clock, not waited out in a browser; the browser tests cover a lost session instead.
- Some lifecycle checks accept more than one correct answer (for example 403 or 404 for "not yours", or "refused or ignored" for extra fields). They prove the protection holds, not which of the allowed responses is used. A few (for example C06 markup in titles, C17 editing a Published tender, G24 broker reading an evaluation) only prove "no server error".
- File upload was exercised with PDFs and a few refused types, not every allowed type.
- The lifecycle script is a manual kit (like earlier stages), not part of `npm test`; it needs the demo app, a scratch database and, for the AI section, a llama-server.

## 13. Final assessment

The system completed the full lifecycle for all four roles on the real stack, and no access-control, sealed-bid, or human-authority failure was found. One genuine application defect (modal dialog keyboard handling) was found and fixed; one existing browser test was fixed because its locator was wrong. All results are reported with the stand-in model clearly separated from real-model claims. Recommended: accept Stage 25, with the real-model validation (Stage 24) still outstanding for the AI quality claims.

## How to re-run

```
# scratch database, seeded
npm run demo:seed            # MONGODB_DEMO_URI, MONGODB_DEMO_DB_NAME (contains "demo"), DEMO_SEED_PASSWORD
npm run demo:dev             # LLAMA_SERVER_URL=... for the AI part
DEMO_SEED_PASSWORD=... MONGODB_DEMO_URI=... MONGODB_DEMO_DB_NAME=... node tests/e2e/stage25-lifecycle.cjs
npx playwright test stage25-ui.spec.ts
```
Optional: `LLAMA_STOP_CMD` (a command that stops the AI server) enables the "AI server down" section; `APP_LOG` points at the app's log file for the log-hygiene checks.
