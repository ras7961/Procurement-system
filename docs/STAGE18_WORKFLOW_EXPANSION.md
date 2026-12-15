# Stage 18 — Procurement Workflow Expansion & Advanced Intelligence

Branch `stage-18-workflow-expansion` (from the Stage 17 branch). `main` untouched, nothing pushed. No new roles, no new permissions, no new npm dependencies.

## Audit: what existed and what was missing
| Area | Before Stage 18 | Added |
|---|---|---|
| 1 Procurement requests | none (tenders were created directly) | request entity, workflow, documents, UI, request → Draft tender |
| 2 Supplier bid tracking | per-tender bid list only | **My bids** page, stage and timeline per bid |
| 3 Role-based AI assistant | per-bid AI analysis, follow-up questions | assistant for all four roles, role guides |
| 4 Compliance matrix | AI "Compliance Check" per bid | requirement/criterion × evidence matrix + committee review |
| 5 Procurement intelligence | none | price comparison with history, indicator/estimate/fact labels |
| 6 Delay prediction | overdue milestone counts only | risk levels with reasons, "Insufficient data" when history is thin |
| 7 Transparency portal | none | public pages and API, allow-listed fields |
| 8 Advanced analytics | trends, participation, awards, contracts, milestones, suppliers, performance | timelines, competition (single-bid indicator), contract delivery / delay trends |

Also fixed (commit 9e0b0e7): the broker named as award approver could not see the award.

## What was built
**Requests** (`ProcurementRequest`, `ProcurementRequestUseCase`, `MongoProcurementRequestRepository`, `/api/requests/**`, `/requests`). Administrator creates, edits (Draft), assigns a broker, submits, cancels. The assigned broker starts review, approves, rejects, returns for changes, converts. Conversion creates a Draft tender through `TenderManagementUseCase`; it never publishes or awards. Out-of-scope requests read as 404. Documents (supporting, budget approval) reuse the document module.

**My bids** (`SupplierBidTrackingUseCase`, `/api/my-bids`, `/bids`). Supplier sees only own bids. A bid shows "Awarded to you" only for an Approved award naming that supplier; no winner or competitor data is ever shown.

**Compliance matrix** (`ComplianceMatrixUseCase`, `/api/bids/[id]/compliance-matrix`). Rows are the tender's real requirements and criteria. Evidence is found by plain term matching in the proposal and readable attachments; statuses: Evidence found, Partial evidence, No evidence found, Not assessable. These are indicators. Only the Evaluation Committee records a decision (Confirmed met / Partially met / Not met / Needs clarification); no scores are created or changed. Latest AI compliance observations are displayed for review.

**Procurement intelligence** (`priceAnalysis.ts`, `delayRisk.ts`, `ProcurementInsightsUseCase`, `/api/insights/*`, `/insights/delay-risk`). Administrator and broker only. Every insight is labelled fact, indicator or estimate. Fewer than 3 comparable past tenders (price) or too little history (delay) gives "Insufficient data", never a guess.

**AI assistant** (`AssistantUseCase`, `/api/assistant`, `/assistant`). Uses the existing `AIServiceInterface` (llama-server). Context is built only from records the caller may already read through existing use cases; suppliers never get the tender budget or other suppliers' bids. Output goes through `validateAIOutput`; decision-like answers are replaced by the standard notice. Nothing is stored, nothing is decided, no scores are touched. **Stage 27 update:** the assistant is grounded in a playbook plus the caller's own work, returns validated clickable next steps, and saves each turn for its owner for 90 days (clearable, rateable; administrators see counts only). It still decides and scores nothing. See `docs/STAGE27_AI_ASSISTANT_GROUNDING.md`.

**Public portal** (`PublicPortalUseCase`, `/api/public/*`, `/public`). No sign-in. Only Published, Closed and Awarded tenders; allow-listed fields; award info only for an Approved award (date, supplier name, contract amount). No budget, bids, evaluations, documents or user data.

**Analytics** (three reports in `reportDefinitions.ts` / `ProcurementAnalyticsUseCase.ts`, built from existing read-only repository queries; no repository interface changed): tender timelines, tender competition (single-bid indicator), contract delivery and delay trends. Administrator, broker and (for timelines/competition) committee scope as the existing section rules allow; never Suppliers.

## Verification (what was actually run)
- `npx tsc --noEmit`: clean. `npm run lint`: 0 errors, 0 warnings. `npm run build`: succeeds.
- Full `vitest run` against real local MongoDB 8 (replica set and standalone): **132 files, 2600 passed, 3 skipped, 0 failed**. The 3 skips are tests gated on services not available here.
- New unit tests (in-memory repositories): requests 4, my bids 3, compliance 8, insights 9, assistant 7, public portal 6, Stage 18 analytics 4.
- New **real-MongoDB** tests: `tests/integration/mongo-stage18.test.ts` (request and compliance-review repositories, both topologies). Existing Mongo analytics tests updated for the new report list and pass.
- Existing guard tests were adjusted deliberately, and disclosed here: navigation test (the "AI assistant" link is common to all signed-in roles), the no-approve-route test (request `approve`/`reject` routes whitelisted; they move a request, not an award), and the Awarded-status writer guard (a read-only history filter was moved into a named constant; it writes nothing).
- **Browser verification** (Playwright, Chromium, scratch demo database, synthetic data): `tests/e2e/stage18-workflows.cjs`, 26 checks passed in two consecutive runs: public portal signed out (no budget/bid data, private pages still need sign-in); empty request form validation; request create → submit → only the assigned broker can open it → review → approve → convert to Draft tender; delay-risk page for a broker; supplier My bids page; supplier refused on requests and delay risk (UI and API 403); assistant with no AI server reports unavailability; no horizontal overflow at 375px on `/public` and `/login`.

## Not verified / limitations
- **A real llama-server was never run.** Assistant answers and AI compliance observations were tested with fakes only. Only the "AI unavailable" path was seen in a browser.
- Browser checks were **not** run for the compliance matrix panel, price-insight panel, new analytics reports in the Reports UI, or request document upload; these are covered by unit/API tests only.
- Evidence matching is keyword based and can miss paraphrases or scanned files; humans must review.
- Delay and price indicators are heuristics with documented thresholds, not predictions; they are advisory.
- Public statistics read at most 2000 tenders.
- Reports are not duplicated, but the Reports screen lists the three new ones through the existing generic list; no new charts were added.
- Approver/tender dropdowns on the Award authority page and a copyable user-ID column remain open from earlier requests.

## Follow-up fixes (after Stage 18 hand-over)
1. **Award approval is private to the assigned approver.** Once the Administrator assigns an active approver to a tender, only that broker (plus the Administrator and counted committee members) sees the award; the tender's own broker and other brokers no longer do. With no active approver the tender's own broker still sees it. (`awardHandlerId` in `awardAccess.ts`.)
2. **The approver creates and manages the contract.** `CreateContractFromAwardUseCase` accepts the award's handler broker; the contract's `brokerId` is that approver, so the same broker activates it, verifies milestones and completes or terminates it. The demo seeder was updated accordingly.
3. **Suppliers can start milestones and submit deliverables** (previously "You do not have permission"): permitted with `contract:read` on their own non-draft Active contract, only for `start` and `submit-deliverable`; verify, approve and reject stay broker/administrator only. The Submit dialog now asks for the required evidence references (it never sent them before, so the API would have rejected it); verify/reject require notes.
Tests: new/updated unit tests in `contract-api.test.ts` and `award-api.test.ts`; full suite 132 files, 2602 passed, 3 skipped. Browser check on the demo database: broker1 and broker2 see disjoint awards; supplier submitted a deliverable through the UI; the handler broker verified and approved it; the supplier is refused approve (403); the other broker gets 404. Not browser-tested: contract complete/terminate buttons (unchanged code), and the `journey-award-contract.cjs` script was edited to use the approver account but not re-run.

## Follow-up 2 (supersedes items 1 and 2 above)
1. **Approver visibility.** A pending, rejected or returned award is visible only to the tender's assigned approver (plus Administrator and counted committee members). The approver can also READ that one tender, its evaluation results, methodology, progress and collective summary (so they can check before deciding); never another tender, never any write, and not the bid list. The tender's own broker sees the award once it is Approved.
2. **Contract creation reverts to the tender's own broker** (or the Administrator). The approver only approves; the contract's `brokerId` is the tender's broker again, and that broker manages the contract and verifies milestones. The demo seeder and the old journey script were put back accordingly.
3. **Milestone delivery documents.** The Submit deliverable dialog now takes file attachments (uploaded as "Delivery evidence" on the milestone before submitting; if an upload fails nothing is submitted); typed references remain optional when files are attached. The contracted Supplier may attach files (policy: own contract, milestone In Progress, before submission; no delete, no replacing others' files). After submitting, and once a milestone is Completed, the upload form disappears for the supplier and the documents stay downloadable; Completed milestones are read-only for everyone. The contract-level document panel is read-only for suppliers.
Tests: updated `award-api`, `contract-api`, `document-access`; full suite 132 files, 2602 passed, 3 skipped. Browser (demo DB): approver read the tender, results and methodology and saw the ranking on the evaluation page; a supplier attached a PDF in the submit dialog, it was stored on the milestone, and no upload form remained afterwards. Not browser-verified: that an unrelated broker is refused the approver's tender (covered by unit tests); the evaluation page still shows an editable methodology form to the approver, though the server refuses the save.
