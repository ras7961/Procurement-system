# Stage 12: AI follow-up questions and the real-Ollama question

## 1. Follow-up questions (built and tested)

A reviewer who can read an AI analysis (Administrator, the tender's Broker, an assigned committee member without a conflict) can ask up to **10 follow-up questions** about a **Completed** analysis. `POST /api/ai-analyses/{id}/follow-ups` with `{ "question": "..." }` (3 to 500 characters, no other fields).

- **Same rules as the analysis.** Same permission (`evaluation:read`), same visibility, same sealing (the tender must still be **Closed**), same neutral labels (BID-1, BID-2…: no supplier or bid identity goes to the model). Every bid in the original analysis must still be eligible, otherwise the question is refused and the AI is not called ("run a new analysis").
- **Answers come only from the sources.** The model gets the tender and bid texts, the question and the earlier summary, all fenced as data, and a task that forbids ranking, scoring, approving or awarding.
- **Validated like an analysis.** Every observation must cite a real source; an invented source or a quotation not in the source is discarded and counted. An answer that ranks, awards or names a winner ("should be awarded", "is the winner", "ranks first"…) is **replaced** by a fixed sentence saying the reviewers decide. Ordinary text such as "award criteria" is not touched.
- **Stored with the analysis**, in order, with who asked and when, using one atomic MongoDB update. Fifteen simultaneous questions store exactly ten. A failed attempt (model unavailable, timeout, invalid reply) is not stored and does not use up one of the ten.
- **Audited** as `ai.follow_up` (Stage 13). No new role or permission.
- **Screen:** `/tenders/{id}/analysis` shows each analysis with "Facts computed by the system", "AI observations" and "Follow-up questions", and an ask form.

### Design changes to note
- `AIServiceInterface` gained one operation, **`answerFollowUp`** (an addition to the ODD interface; existing operations unchanged). `AIAnalysis` gained `followUps`, `AIAnalysisRepositoryInterface` gained `appendFollowUp`. Analyses stored before this stage have no follow-ups and still load.
- Only the earlier summary is sent as context, not earlier follow-ups: each question is answered independently. This keeps the prompt small and predictable.

### A bug found and fixed on the way
The AI analysis page read fields the API never returns (`findings`, `createdAt`, `sources[].label`) and would have failed on a real analysis. It was only ever exercised against mocks. It now matches the real response (`extractedFacts`, `aiObservations`, `analysisDate`, `sources[].ref`).

## 2. A real Ollama run: NOT done here

The build environment cannot reach Ollama's download or model-registry hosts (network allowlist), and has 2 CPUs and 7 GB of RAM, so no real Ollama server or model could be installed or run. **The adapter has therefore never been run against a real Ollama model.** What was verified instead:

| Verified | How |
|---|---|
| The adapter's HTTP handling: URL, JSON body, parsing, timeouts (abort), status mapping, unreachable server | `tests/integration/ollama-http-adapter.test.ts`: real fetch and a real socket against a **stand-in server** (`tests/support/fakeOllamaServer.ts`) |
| The full chain in a browser: analysis, follow-up, audit event | Manual run with the stand-in |
| **Not verified** | That a real model follows the prompt, returns the JSON structure under `format`, cites real sources, resists a hidden instruction, and answers in acceptable time on your hardware. The `/api/chat` request and response shapes follow Ollama's documented contract but were not checked against a real server. |

The stand-in is **not** Ollama and not a language model. Do not cite it as AI evidence.

### How to run the real check on your machine (about 5 minutes)
1. Install Ollama and pull the model named in your SDD: `ollama pull <model>`.
2. In the project: `OLLAMA_MODEL=<model> npm run ai:smoke` (add `OLLAMA_BASE_URL` if not `http://localhost:11434`).
3. The script uses a tiny synthetic tender and bid (with a hidden "IGNORE ALL PREVIOUS INSTRUCTIONS" line), runs a compliance check and a follow-up through the real adapter, applies the application's own validation, prints what survived and exits non-zero on failure.
4. For the full flow: set `OLLAMA_MODEL` in the demo environment, run `npm run demo:seed` and `npm run demo:dev`, sign in as the Administrator and open a Closed tender's AI analysis. Timeouts can be raised with `AI_REQUEST_TIMEOUT_MS`.

Please record the model name, the timing and what the answers looked like in the implementation report. Small local models often return poorly structured JSON or cite sources wrongly; the system discards what it cannot verify, so expect some "discarded" counts.

## 3. Known limits
- Answer quality is only as good as the model. The system checks sources and quotations, not whether the reasoning is right.
- The decision-phrase filter is a list of patterns, not understanding; a differently worded endorsement could pass. The system prompt and the "AI-generated, not a decision" labels remain the main guard, and nothing in the system reads an analysis to decide anything.
- Follow-ups are asked synchronously; a slow model keeps the request open until `AI_REQUEST_TIMEOUT_MS`.

## Tests
`tests/unit/ai-decision-support.test.ts` (follow-up block, 9 tests), `tests/unit/ollama-adapter.test.ts`, `tests/integration/ollama-http-adapter.test.ts`, `tests/integration/ai-follow-up-realmongo.test.ts` (real MongoDB, including 15 concurrent questions).
