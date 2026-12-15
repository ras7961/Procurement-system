# Stage 16: usability requests

Branch `stage-16-usability-requests`. This records what was **actually built and tested**. Nothing was pushed and `main` was not touched.

## Requests and outcome

| # | Request | Outcome |
|---|---|---|
| 1 | Contract details side by side when writing the contract | Done. `/contracts/new?awardId=…` shows the form on the left and a read-only "Award reference" panel on the right (winning supplier, winning bid and technical proposal, tender description, requirements and criteria, the approval decision). Title, description, amount and a starter terms text (from the tender requirements) are pre-filled and editable. Stacks on narrow screens. |
| 2 | Committee can inspect all tender documents and submissions | Done in the UI. The committee workspace shows the tender documents and, per bid, the proposal and the bid's attached files. The server-side access rules were already in place (assigned, conflict-free, counted members; Draft/other-tender data stays hidden). No access rule was loosened. |
| 3 | Attach documents when submitting a bid; committee reads and analyses them | Done. The bid form has a file picker; each file goes through the existing secure upload (type, size and content checks). The committee reads the files in the workspace. The AI can read **.docx and .csv** attachments only (see limits). |
| 4 | Published tenders close automatically at the deadline | Done. An in-process job (Next.js instrumentation hook) closes every Published tender past its deadline using the existing `Tender.close` rule, announces `tender.closed`, and also delivers notifications. Settings: `IN_PROCESS_JOBS` (`false` to disable), `IN_PROCESS_JOBS_INTERVAL_SECONDS` (default 60, clamped 5–3600). |
| 5 | Note explaining the conflict-of-interest declaration | Done (`data-testid="conflict-note"` on the declaration form). |
| 6 | Notify on everything, including signing in | Partly. See "Notification scope". |
| 7 | "Awarded" not shown after award; continue to contract; downloadable contract | Done. After approval the award page and the tender page show an **Awarded** notice (winner, amount, "decided by an authorized person, not by AI") with the next step: create the contract, or open it and download its PDF. `GET /api/contracts/[id]/pdf` returns the contract as a PDF (same visibility as reading the contract). |
| 8 | Switch local AI to a Groq API key | **Not done, by your decision** ("Keep local AI only"). Cloud AI would send tender and bid data to a third party. |

## Why the Awarded status looked missing

The status rule was already correct: only an approved award decision moves a Closed tender to Awarded. The screens simply never said so (an "Approved" badge and a small link). The notice above fixes the presentation; no status rule changed.

## Design decisions that changed earlier documented rules (please review)

1. **Timers in the web app.** Stages 7 and 10 had guard tests saying no timer or instrumentation hook exists in `src`. Auto-close needs one. The tests now allow exactly one: `src/infrastructure/scheduling/InProcessJobs.ts`, started from `src/instrumentation.ts`. Award reconciliation is still not started by the web app. The architecture test treats `src/instrumentation.ts` as a framework entry that may import only from `infrastructure/`.
2. **AI and documents.** Stage 8 had a guard test saying the AI modules never touch documents. Reading bid attachments needs that. The test now allows exactly two files (`bidDocumentTexts.ts`, read-only: `findByEntity("bid")` + `get`; and `AIDecisionSupportUseCase.ts`). Attached text is passed to the model as untrusted, sanitised, length-limited sources, labelled by anonymous bid label. The AI still cannot score, rank or award, and its output is still validated.
3. **No ODD interface changed.** An attempt to add `findPublishedDueBy` to `TenderRepositoryInterface` was reverted (the "exactly the ODD operations" test caught it); auto-close pages through the existing `findAll`.
4. New workflow event types `account.daily_summary`, `account.password_changed` and entity type `user` (the daily briefing replaces a per-sign-in notification).

## Notification scope (what "everything" means here)

Already notified before this stage: tender published/closed/cancelled, bid submitted/withdrawn, evaluation report, award pending/approved/rejected/returned, reevaluation, contract created/activated/suspended/resumed/completed/terminated, milestones, committee assignment events. New: **sign-in** and **password change** go to the account owner only, with fixed text (no IP, device or location is stored). Not added: a confirmation to the actor for every action they take themselves. Say if you want that.

## Known limits

_Update: the first two limits below (PDF/Excel not read by the AI; Amharic printing as `?`) were removed in Stage 17, see `docs/STAGE17_PDF_AMHARIC.md`._

- The AI reads `.docx` and `.csv` attachments. **PDF, Excel and images are not read** (no parsing library is installed); the analysis names them as "NOT read by the AI" so the reviewer knows a person must read them.
- The contract PDF uses the standard Latin-1 PDF fonts. Characters outside Latin-1 (for example Amharic/Ge'ez) print as `?`. A PDF with an embedded Ethiopic font needs a font file and a library; it would plug in behind `ContractPdfRendererInterface`.
- Auto-close and notification delivery run inside the web server process. If the server is stopped, nothing closes until it runs again (then it catches up). With several server instances each runs the job; closing is idempotent (compare-and-set on status).
- The "contract already exists" lookup on the award page lists up to 100 contracts client-side.
- Turbopack prints a "dynamic filesystem access" tracing warning for the instrumentation entry (the container uses local file storage). The build succeeds.

## Files

Added: `src/infrastructure/scheduling/InProcessJobs.ts`, `src/instrumentation.ts`, `src/usecases/contract/ContractDocumentUseCase.ts`, `src/interfaces/services/ContractPdfRendererInterface.ts`, `src/services/SimplePdfContractRenderer.ts`, `src/app/api/contracts/[id]/pdf/route.ts`, `src/presentation/contracts/AwardReference.tsx`, `src/usecases/ai/bidDocumentTexts.ts`.
Changed: tender use case (`closeExpiredTenders`), container, Login/ChangePassword use cases (event), notification templates and recipient resolver, workflow event entity, AI use case, controller, bid/committee/award/tender/contract screens, `globals.css`, README env table, architecture analyser, four guard tests.

## Tests actually run

- Unit: `tender-auto-close`, `contract-pdf`, `ai-bid-documents`, plus additions to authentication and notification-processing tests.
- Real PDF check: a rendered 3-page sample was opened with poppler (`pdfinfo`/`pdftotext`): A4, 3 pages, text intact. (A first version had wrong page references and poppler caught it; fixed and a regression assertion added.)
- Browser (real Chromium against the seeded demo database, real local MongoDB replica set): `tests/playwright/stage16.spec.ts`, 4 tests: Awarded notice + side-by-side form + PDF download; attach file while bidding; sign-in notification; a tender closing by itself after its deadline.
- Full unit run against real local MongoDB (standalone and replica set): 124 files, 2550 passed, 3 skipped. `tsc`, `eslint` and `next build` clean.
- Full Playwright run on a fresh seeded database: 50 passed, 1 failed (the Stage 16 Awarded test, on a cold dev server where the page's first API requests compile on demand; it passed on re-run once warmed, so the cause is believed, not proven, to be timing; its timeout was raised to 45 s). Two bid-form tests (the existing `workflow.spec.ts` and the new attach test) were flaky because typing before React hydrates is wiped; both now wait for the page to settle and passed 3 of 3 repeats. This also edits the existing `workflow.spec.ts`.
- Four existing guard tests failed against the new design and were updated on purpose (see "Design decisions"); a container test now mocks the event outbox.
- **Not tested:** a real llama-server (never run); AI analysis of an actual .docx through the real model; opening the PDF in Word/Acrobat (only poppler).
