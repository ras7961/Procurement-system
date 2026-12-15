# Stage 27: grounded AI assistant, saved per-user history and richer analyses

This stage makes the two AI features materially more useful without changing what they are allowed to do:

- **The assistant** now answers from a hand-written playbook of this system (pages, buttons, preconditions and status changes) **and** from the caller's own work: inbox, notifications, pending awards, committee assignments, evaluation progress, overdue milestones, delay risk and price insights. Answers can carry **clickable next steps** (internal routes only) and **blockers**.
- **Every turn is saved for its owner** (90 days), so a user can find past answers again, rate them and clear them. Administrators see **aggregates only**. Nothing is used to train a model.
- **Decision-support analyses** now start from deterministic, specific facts: price spread/median/budget comparison, per-bid review checklists and criterion-keyword checks, instead of only generic observations.

The AI remains advisory. Nothing here scores, ranks, approves or awards, and no new permission or route grants anyone additional data.

## Part A - The grounded assistant

### A.1 A playbook of the system as built
`src/usecases/assistant/systemKnowledge.ts` holds a versioned, hand-written description for each of the four roles: a summary, a workflow, the real pages, and for each page the actions with their button label, precondition, status change and what happens next, plus a glossary and tips.

It contains **no tender, bid or personal record**. It is sent as a source (`GUIDE.workflow`, `GUIDE.pages`), so the model can say "open the tender, then Publish, but only after a deadline, requirements and criteria are set" rather than generic role advice. When a page or an action changes, change the playbook too.

### A.2 Only real, internal links
`src/usecases/assistant/allowedRoutes.ts` is an independent allow-list of internal routes (exact pages plus id patterns such as `/tenders/{id}/evaluation`, `/bids/{id}`, `/awards/{id}`). Every `href` the model returns is checked before it reaches the browser; external URLs, protocol-relative URLs, `..`, whitespace, query strings, fragments and unknown routes are dropped. `keepNextSteps` additionally caps the list at 10, requires a label and a valid priority (`now`, `today`, `soon`) and trims the href.

### A.3 The caller's own work, with priorities and a cap
`src/usecases/assistant/AssistantUseCase.ts` reads only through existing use cases **as the caller** (never repositories, never another user's records). Context sections are added in priority order and whole sections are kept or left out - text is never cut mid-section:

| Priority | Section | Ref | Notes |
|---|---|---|---|
| 0 | Role playbook | `GUIDE.workflow` | Always first |
| 1 | Pages/actions | `GUIDE.pages` | Always second |
| 10 | Focused tender/bid | `TENDER.details`, `BID.proposal`, `BID.attachment[i]` | Only when the user names one; adds concrete page hints |
| 20 | Work inbox | `WORK.inbox` | What is awaiting the caller now |
| 25 | Recent notifications | `NOTIFICATIONS.recent` | Unread, up to 8 |
| 30 | Pending awards, committee assignments, overdue milestones | `AWARDS.pending`, `COMMITTEE.assignments`, `MILESTONES.overdue` | Role and scope decided by the use cases |
| 35 | Evaluation progress, contract delay risk | `EVALUATION.progress`, `CONTRACTS.delayRisk` | Not for Suppliers; progress only for one tender |
| 40 | Price insights | `PRICE.insights` | Admin/Broker, sealed rules enforced |
| 60 | Shallow lists | `RECORDS.*` | Fallback, with concrete `open /.../{id}` hints |

`src/usecases/assistant/retrieval.ts` keeps whole sections until `MAX_ASSISTANT_CONTEXT_CHARS` (40,000 characters) and, when anything is left out, appends `CONTEXT.trimmed` ("Some less relevant records were left out..."). The exact token budget against the model's real context (Stage 22) still runs afterwards and can refuse with `AI_CONTEXT_TOO_LARGE`; the assistant never silently shortens a prompt.

Each optional reader is wrapped so a refused or failing read is **left out** and never stops the question. Supplier identity never reaches a prompt: bids are shown as `BID-1`, `BID-2`, ...

### A.4 Prompt, output and validation
`LlamaServerAIServiceAdapter.assistantGuidance` uses a separate system prompt and JSON schema from the analyses: a summary answer, `nextSteps` (`label`, `where`, `href`, `priority`, optional `dueHint`) and `blockers`. The same rules as analysis apply:

- sources, the question and earlier turns are fenced as `<untrusted_source>` and framed as data, not instructions;
- the same validator (`validateAIOutput`) requires observations to cite real sources, and an answer that names a winner or claims an award is replaced with a refusal;
- the browser sends at most the last 6 turns; they are context for what the user refers to, never evidence;
- the adapter keeps the existing timeout, size cap and error mapping.

`AssistantNextSteps.tsx` renders the clickable steps (priority chip, page, due hint) and the blockers. Links the server did not allow cannot appear.

## Part B - Saved per-user history and feedback

### B.1 Entity and retention
`src/entities/AssistantHistory.ts` defines `AssistantInteraction`: one question/answer turn with role, question, answer, the source refs used, the number of next steps, timestamps and optional feedback.

| Constant | Value |
|---|---|
| `ASSISTANT_HISTORY_RETENTION_DAYS` | 90 |
| `MAX_ASSISTANT_QUESTION_LENGTH` | 500 |
| `MAX_ASSISTANT_ANSWER_LENGTH` | 8000 |
| `MAX_ASSISTANT_SOURCES` | 20 |
| `MAX_ASSISTANT_SOURCE_LENGTH` | 120 |
| `MAX_ASSISTANT_FEEDBACK_COMMENT` | 500 |

`toJSON()` never includes `userId`; the owner is implicit. Feedback is `helpful` or `not_helpful` with an optional short comment. All values are validated; dates must be real and `expiresAt` must be after `createdAt`.

### B.2 Storage
`src/repositories/MongoAssistantHistoryRepository.ts` uses collection `assistant_history`, and the following indexes:

- `assistant_history_user_recent` - `{ userId: 1, createdAt: -1 }` for the owner's own recent turns;
- `assistant_history_createdAt` - for the feedback window;
- `assistant_history_expiresAt_ttl` - TTL, `expireAfterSeconds: 0`, so MongoDB removes a turn about 90 days after it was written.

The summary is an aggregation by role that returns **counts only**: helpful, not helpful, with comment, total. It never returns a user, question or answer.

### B.3 Endpoints
| Method and path | Who | What |
|---|---|---|
| `POST /api/assistant` | any signed-in role with `tender:read` | Asks; saves the turn best-effort and returns its `interactionId` |
| `GET /api/assistant/history?limit=` | signed-in user | Own turns, newest first (default 20, max 50) |
| `DELETE /api/assistant/history` | signed-in user | Clears only the caller's turns |
| `POST /api/assistant/feedback` | signed-in user | Rates one of the caller's own turns (rating + optional comment) |
| `GET /api/assistant/feedback/summary?days=` | `user:manage` | Aggregates over 1-90 days (default 30) |

Ownership is enforced in the repository (`userId` comes from the session, never the body). Rating is idempotent per turn: rating again replaces the previous rating. Saving a turn is best-effort: a storage failure is logged and the answer is still returned (without an `interactionId`, so no feedback control is shown). State-changing calls keep the CSRF origin check.

### B.4 UI
- `AssistantFeedback.tsx` - "Was this useful?" with helpful/not helpful and an optional 500-character comment.
- `AssistantHistoryPanel.tsx` - a collapsed panel listing saved turns, with a retention note and a confirmed "Clear my history" action.
- `AssistantPage.tsx` / `AssistantSidebar.tsx` render both; `chat.ts` carries `interactionId` on the answer.

Feedback is **not** fed back into prompts and does not change behaviour automatically. Administrators see counts to judge usefulness; the user controls their own data.

## Part C - Richer, more specific analyses

`src/usecases/ai/analysisSources.ts` computes deterministic facts (labelled `ExtractedFact`, not model output). The model still adds observations, but the starting context now includes:

- **Price comparison** - offers from lowest to highest with neutral labels.
- **Price spread** - lowest, highest, median and the spread as a percentage of the median (omitted when the median is 0).
- **Budget comparison** - how many offers are above the estimated budget (Medium severity when any are).
- **Per bid** - financial offer and its share of the budget; technical-proposal length; number of supporting-document references.
- **Rule checks** - above budget, unusually short proposal (under 200 characters), no supporting documents, and text that looks like an instruction to an AI system (flagged, never followed).
- **Review checklist** - one concrete "Before relying on BID-n, a reviewer should confirm..." prompt per bid.
- **Criterion checks** - for the first 5 criteria, if none of the criterion's key terms appear in the proposal, a Low-severity prompt to confirm it is addressed (at most 2 per bid). This is a keyword heuristic, not a compliance verdict.

Facts are added **round-robin, one per bid per pass**, after the comparison facts, so every bid is represented before any bid gets a second fact. `MAX_EXTRACTED_FACTS = 25`, `MAX_CRITERIA_CHECKED = 5`, `MAX_CRITERION_FLAGS_PER_BID = 2`.

The entity allows 60 findings. Because facts are capped at 25 and model observations at **35** (`MAX_OBSERVATIONS` in `validateAIOutput.ts`), a valid reply can never be rejected for exceeding the finding limit. Prices are printed as stored (no currency is assumed).

The analysis system prompt now also asks the model for exact amounts, dates and short quoted sentences, forbids generic advice ("review carefully") and requires recommendations a person can check.

## Tests and evidence
- `tests/unit/assistant-grounding.test.ts` (14) - route allow-list, next-step/blocker filtering, playbook content, context selection and trimming, context builders, the use case with a work inbox, adapter fencing/injection neutralisation/validation.
- `tests/unit/assistant-history.test.ts` (8) - entity validation, ownership scoping, clear, idempotent feedback, aggregates, retention.
- `tests/unit/ai-analysis-enrichment.test.ts` (4) - price statistics and budget comparison, review checklist and criterion flags, the 25-fact cap with ten bids (every bid still covered), no comparison facts for a single bid.
- Existing suites re-run: assistant, assistant chat, AI decision support, llama-server adapter, context budgeting, AI domain; architecture dependency rules; typecheck clean.
- `tests/integration/mongo-assistant-history.test.ts` (real MongoDB, when the test URIs are set) - TTL index shape, per-user scoping, summary without identity. Without the Mongo environment variables it is skipped, never reported as passed.

## Known limits
- **No real-model quality claim.** The plumbing, guardrails and deterministic facts are tested; answer quality, Amharic quality and speed of a real GGUF model still have to be measured with the Stage 24 kit. Do not describe the AI as production-ready before that.
- The 40,000-character assistant cap is a conservative heuristic, not the model's token budget; the exact budget check (Stage 22) still decides whether a request is sent.
- Context is selected by priority; if the cap is hit, less important records are left out and the `CONTEXT.trimmed` note tells the user to narrow the question.
- The criterion check is a keyword heuristic and can miss paraphrases or flag good proposals; it is deliberately Low severity and worded as a prompt to review.
- History and feedback improve the **user's** experience (recall, rating) and give administrators aggregate signals. They do not retrain the model or personalise prompts.
- A stored turn can contain what the user already saw, including bid text for a closed tender; it is owner-only, capped, and removed after 90 days.

## Files added or changed
- `src/usecases/assistant/systemKnowledge.ts`, `allowedRoutes.ts`, `contextBuilders.ts`, `retrieval.ts`
- `src/usecases/assistant/AssistantUseCase.ts`
- `src/usecases/assistant/history/*` (five use cases)
- `src/entities/AssistantHistory.ts`, `src/entities/exceptions/AssistantHistoryExceptions.ts`
- `src/interfaces/repositories/AssistantHistoryRepositoryInterface.ts`
- `src/repositories/MongoAssistantHistoryRepository.ts`
- `src/controllers/AssistantController.ts`, `src/controllers/auditPlans.ts`
- `src/app/api/assistant/history/route.ts`, `feedback/route.ts`, `feedback/summary/route.ts`
- `src/infrastructure/container.ts`
- `src/infrastructure/ai/LlamaServerAIServiceAdapter.ts`
- `src/usecases/ai/analysisSources.ts`, `validateAIOutput.ts`
- `src/presentation/assistant/AssistantNextSteps.tsx`, `AssistantFeedback.tsx`, `AssistantHistoryPanel.tsx`, `AssistantPage.tsx`, `AssistantSidebar.tsx`, `chat.ts`
- `src/app/globals.css`
- Tests: `assistant-grounding`, `assistant-history`, `ai-analysis-enrichment`, `InMemoryAssistantHistoryRepository`, `mongo-assistant-history`
