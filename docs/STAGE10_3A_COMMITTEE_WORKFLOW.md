# Stage 10.3A: Evaluation Committee workflow

Branch `stage-10.3a-evaluation-committee-workflow` (not merged, not pushed). Stage 11 work was not started.

## What was built (and where)

| Area | Implementation |
|---|---|
| AI runtime | llama.cpp `llama-server` over HTTP replaces Ollama everywhere (`LlamaServerAIServiceAdapter`, `docs/AI_LLAMA_SERVER.md`). The frontend never calls the AI server. |
| Weighted criteria | `EvaluationCriterion` inside the methodology (`EvaluationSetup.criteria`): server-generated ids, weights total 100, unique names, max 20, locked once bids exist. Evaluators score each criterion with comment and evidence reference (`Evaluation.criterionScores`, `scoreCriterion`). The technical score is calculated: sum of `weight x score / maxScore`. A tender without criteria keeps the original single technical score (nothing is invented retroactively). |
| Assignment deadline | Optional `CommitteeAssignment.evaluationDeadline`, set or cleared by the Administrator (`PATCH /api/tenders/{id}/committee/{evaluatorId}`, audited). |
| Notifications | Events `committee.assigned`, `assignment_changed`, `assignment_removed`, `deadline_approaching`, `collective_ready` through the existing outbox (idempotent, fixed text, link to the tender, deadline read from the stored record). "Report submitted" is the existing `evaluation.report.completed`. |
| Independence | Committee members get no combined ranking until every counted member has submitted every bid (`collectiveReady`). Previously a member could see the ranking early. |
| Progress | `GET /api/tenders/{id}/committee-progress` (Administrator, owning Broker, counted members): counts only, never a score or conflict details. |
| Collective stage | `GET /api/tenders/{id}/collective-evaluation` (counted members, only when ready): per bid, each member's criterion scores, mean, min, max, spread, flagged discrepancies, plus the methodology's own ranking. `CollectiveAnalysis.analyseBidCriteria`. |
| Deliberation | Append-only `DeliberationRecord` (`POST/GET /api/tenders/{id}/deliberations`): committee only, validated, closed after the report is submitted. It changes no score and forces no agreement. |
| UI | `/committee` (My assignments with filters, deadline, declaration, progress) and `/committee/{tenderId}` (details, methodology and criteria, criterion scoring with live calculated score, draft save and resume, submit confirmation, collective comparison, deliberation log). Broker criteria editor on the evaluation page; Administrator deadline control on the committee page. Demo seed has a tender with criteria ("Clinic Solar Power Installation"). |
| AI in the committee workspace | The existing AI analysis (Stage 8/12) is used: it already refuses non-members and members with a declared conflict, builds its sources only from the tender and bids the user may read (never scores), fences untrusted text, labels results advisory and fails safely. The workspace links to it. |

## Decisions and assumptions to confirm

- **Discrepancy rule** (system default, not from the SRS or the Directive): a criterion is flagged when the highest and lowest member score differ by more than 30 percent of its maximum (`DISCREPANCY_FRACTION`).
- Aggregation is the existing one: the mean of the members' scores; criterion weights give the technical score; the methodology decides the ranking. Nothing is substituted.
- The deliberation log is the committee's private working record; the Administrator and the Broker cannot read it.

## NOT implemented (be aware)

- **Score adjustments after deliberation** and a **"return for further work" step** (and its notification). Individual evaluations stay immutable once submitted. Needs a design decision (who may reopen, how the original is kept).
- **AI drafting** of committee comments, evidence extraction and deliberation drafts as dedicated functions. Only the existing analysis types are available to the committee.
- The consolidated report is the existing report; it does not embed the deliberation log.
- The old single-score form on the evaluation page cannot score a tender with criteria (the server refuses a typed technical score there); members are linked to the new workspace.
- "My Evaluations" and "Committee Results" are not separate menu items: they are sections of each assignment's workspace.

## Testing actually performed

- Unit and API tests with in-memory repositories: criteria entity and use cases, scoring API, committee notifications (6), collective, progress, deliberation, results gate, view helpers.
- Real MongoDB engine (mongod 8 run locally through mongodb-memory-server and a local replica set): evaluation repository contract (criterion scores), methodology criteria, assignment deadline queries, deliberation records (`tests/integration/mongo-stage-10-3a.test.ts`).
- Seeding the demo database (real replica set, through the in-process API) including the criteria tender.
- Browser (Playwright, Chromium): `tests/playwright/committee.spec.ts` (10 tests: assignments and filters, criterion scoring and validation, draft resume, submit confirmation and finality, independence, progress, broker criteria editor, administrator deadline, collective and deliberation, 375/768/1280 px overflow). One-shot per seeded database (`npm run demo:reset` to repeat).
- llama.cpp: only a stand-in HTTP server was used. **A real llama-server was not run.**
- Not verified: the audit write is not transactional with the action (unchanged from Stage 13).
