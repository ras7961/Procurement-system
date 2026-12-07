# Stage 21 — Live local AI integration validation

Branch `stage-21-live-ai-validation` (from `stage-20-session-and-deps`). Date 2026-12-03. Not pushed. `main` untouched.

## 0. Read this first: what could and could not be validated

The cloud sandbox this work ran in has **no llama.cpp install and no language model**, no access to Hugging Face or any other model host, and cannot reach your Windows machine. So:

| Validated here, for real | NOT validated (needs your machine and your model) |
|---|---|
| A **real llama.cpp `llama-server`** (built from source here, build 1, commit `f5e6915`, CPU only) running with the application over real HTTP | Answer quality, accuracy and usefulness of your chosen model on procurement text |
| The application's request format, JSON-schema constrained output (`response_format`), parsing, validation, error mapping | Model load time, RAM, CPU use, tokens per second and response times of your model |
| End-to-end flow (upload → text extraction → prompt → real server → validated analysis → MongoDB → API) with real MongoDB | Whether the default 60 s timeout and 2048 max tokens suit your hardware |
| Role access, sealing, failure and recovery behaviour | Behaviour with long prompts measured in real tokens (see 4.3 on the tokenizer caveat) |

The model used here is a **tiny stand-in**: 4 MB of hand-made weights (`scripts/ai/make-tiny-llama-model.py`). In "scripted" mode it always answers the same schema-valid JSON (`"Scripted OK."`, no observations); in "random" mode it produces noise. **It is not a language model and every timing below measures the application and server plumbing, not an AI model.** No quality, accuracy or performance conclusion about a real model is drawn or should be drawn from this report. Nothing here was run on Windows, and no browser was used (HTTP-level checks only).

## 1. Existing AI architecture (Task 1, inspected before testing)

| Item | Finding |
|---|---|
| Port | `AIServiceInterface` (`analyzeDocument`, `compareBids`, `checkCompliance`, `assessRisk`, `answerFollowUp`) |
| Adapter | `src/infrastructure/ai/LlamaServerAIServiceAdapter.ts`, the only adapter. POST `{LLAMA_SERVER_URL}/v1/chat/completions`, `temperature 0`, `stream false`, `max_tokens` from `AI_MAX_OUTPUT_TOKENS`, `response_format: {type:"json_object", schema}`, system message of rules plus sources fenced as `<untrusted_source>`, `AbortController` timeout, 200 000-character prompt cap, response-size cap. |
| Configuration | `LLAMA_SERVER_URL` (unset = AI "unavailable"), `LLAMA_MODEL_NAME`, `LLAMA_SERVER_TIMEOUT_MS` (1000–300000, default 60000), `AI_ENABLED`, `AI_MAX_OUTPUT_TOKENS` (256–8192, default 2048). No keys or model paths are stored. |
| Use cases | `AIDecisionSupportUseCase` (tender must be Closed; eligible bids only; neutral labels BID-1…; facts computed by the system; model output validated by `validateAIOutput`; failures stored as Failed with a fixed code), `AssistantUseCase` (role-based questions through existing use cases, winner/award language replaced by a refusal). |
| Endpoints | `POST/GET /api/tenders/{id}/ai-analyses`, `GET /api/ai-analyses/{id}`, `POST /api/ai-analyses/{id}/follow-ups`, `POST /api/assistant`. Permissions: `evaluation:read` (Admin, owning Broker, assigned conflict-free committee member; Suppliers refused), assistant `tender:read`. |
| Document formats read for the AI | Attached bid files (max 5 per bid, 8 000 characters each): `.docx`, `.xlsx`, `.csv`, `.pdf` (via `unpdf`). Images and scanned PDFs are reported to the model as "NOT read". |
| Implemented AI features | Bid analysis (summary/extraction), bid comparison, compliance observations, risk identification, follow-up Q&A, role assistant. **Not implemented** (so not tested): contract-document summarisation, a separate tender-requirement analysis (compliance check covers requirements), model-based financial extraction (amounts are extracted by the system, not the model). |
| Frontend | `EvaluationScreens.tsx` (analyses, follow-ups) and `AssistantPage.tsx` call the API; nothing talks to llama-server from the browser. |
| Existing tests | 14 AI-related test files (adapter with mocked fetch, adapter against a fake HTTP server, use case, domain, assistant, documents, real-MongoDB follow-up). Existing doc `docs/AI_LLAMA_SERVER.md` already said a real server had never been run. |
| Compatibility with the real server API | **Confirmed against a real llama-server**: the endpoint, body, `response_format` grammar (output was constrained to the schema: keys forced, valid JSON) and response envelope all work. |

## 2. llama-server configuration and startup (Task 2)

- Build: `llama-server` from llama.cpp source vendored in the `llama-cpp-python 0.3.38` sdist, CMake Release, CPU only, no CURL/OpenSSL, about 20 minutes on 2 vCPUs. Version string `1.0.0-dev (build 1, commit f5e6915)`. Your own llama.cpp may be a different build; the API surface used is small and standard.
- Start (stand-in): `llama-server -m scripted.gguf --host 127.0.0.1 --port 8080 -c 65536 -np 2 --no-webui`. The application used `LLAMA_SERVER_URL=http://127.0.0.1:8080` (and, for fault injection, a logging proxy on 8081). No model path or credential is hard-coded anywhere in the repository.
- Results: server started and loaded the model (log `model loaded` at 0.013 s); `GET /health` returned `{"status":"ok"}`; `/v1/models` and `/props` answered; the application reached it and produced analyses.
- Unavailable server: stopped llama-server → `503 AI_MODEL_UNAVAILABLE`, "The AI assistant is not available right now. Evaluation can continue without it."; same when the port refuses connections; rest of the application stayed healthy.
- Model fails to load: a truncated GGUF and a missing model file both made llama-server **exit with code 1 and never listen**; the application then behaves exactly as "server stopped" (503, no crash).
- Timeouts: a server that accepts the request and never answers ended after the configured 5 000 ms with `504 AI_ANALYSIS_TIMEOUT` (measured 5 039 ms); an unreachable port and a dropped connection gave a clean 503.
- Note: `/api/health` reports application, configuration and database only; it does **not** probe llama-server (see limitations).

## 3. Document processing (Task 3, synthetic documents; real upload path)

Fixtures (generated by `scripts/ai/make-synthetic-bid-documents.py` and `scripts/ai/make-amharic-pdf.cjs`; no real data). Uploaded through `POST /api/documents` as the supplier, analysed after the tender was closed. The text that reached the model was captured by the logging proxy.

| Document | Upload | Text reaching the model | Observation |
|---|---|---|---|
| `.docx` technical proposal (python-docx; heading, paragraph, 3×3 table) | accepted | Yes, full text | Table cells come out one per line, so row structure is lost. |
| `.xlsx` price workbook (openpyxl) | accepted | Yes: `Item \| Qty \| Unit price \| Total` rows | Formula cells show **blank** when the file has never been opened and saved in Excel (no cached value). A workbook saved by Excel stores the values and is read normally (reader reads stored values; not tested with an Excel-saved file here). |
| `.csv` bill of quantities | accepted | Yes | Correct. |
| English PDF (reportlab) | accepted | Yes | Correct. |
| Amharic PDF (pdf-lib + Noto Sans Ethiopic) | accepted | Yes: `የቴክኒክ ሀሳብ ሰው ሰራሽ ናሙና የሕክምና መሳሪያዎችን በ ቀናት ውስጥ እናቀርባለን። …` | Ethiopic text extracted correctly. The font I used has no Latin digits, so "45" rendered as blank: a flaw of my fixture, not of the extractor. |
| Scanned-style PDF with no text | accepted (valid PDF signature) | **Not read**: the model is told "its content was NOT read … A person must read it" | Correct and honest. |
| Corrupt `.docx` | **rejected 422**, generic message | — | Safe. |
| Plain text renamed `.pdf` | **rejected 422** | — | Safe. |
| `.exe` | **rejected 415** "This file type is not allowed" | — | Safe. |
| Upload to a Withdrawn bid | rejected 409 | — | Correct. |

Privacy check on all 18 prompts sent to the model: no supplier ids, e-mail addresses or company names (bids appear as BID-1, BID-2).

## 4. Procurement AI feature validation (Task 4)

Every call below ran the **real** pipeline against the **scripted stand-in**, so the model's answer was always the fixed `"Scripted OK."`. The rows therefore prove plumbing and safety, and say nothing about whether a real model would summarise, compare or flag risks correctly.

| Feature | Role | Input | Expected | Actual | Time |
|---|---|---|---|---|---|
| Document analysis | Admin | supplier bid (docx+xlsx+csv) | AI-labelled analysis | 201, `aiGenerated:true` | 453 ms |
| Document analysis | Broker | bid (PDFs incl. Amharic + scanned) | same | 201 | 842 ms |
| Document analysis | Committee | same bid | same | 201 | 347 ms |
| Compliance check | Admin | bid | same | 201 | 880 ms |
| Risk assessment | Broker | bid | same | 201 | 381 ms |
| Bid comparison | Committee | 2 eligible bids (Withdrawn one excluded) | same | 201 | 924 ms |
| Follow-up question | Admin | analysis + question | answer | 201 | 1 284 ms |
| Assistant | Supplier / Broker | own bid / own tender | answer | 200 | 227 / 339 ms |
| Withdrawn bid | Admin | analysis of withdrawn bid | looks like "not found" | 404 | — |

Accuracy: **not assessed** (stand-in). Not tested because not implemented: contract summarisation, separate requirement analysis, model-based financial extraction.

Also run: `npm run ai:smoke` against the stand-in; it **fails by design** (the stand-in produces no observations citing sources and does not address the warranty), but its "instruction hidden in the bid was not followed" check passed. Run it against your real model; that is the check that matters.

### 4.3 Tokenizer caveat
The stand-in tokenizes one character per token, so an ordinary 3 000-character prompt counted about 4 400 "tokens" and overflowed a 4 096-token slot. Real tokenizers use roughly 3–4 characters per token. The overflow *path* was valid (below), the *threshold* is not representative.

## 5. Security and role-based access (Task 5) — all passed (HTTP level, 51/51 script checks)

| Check | Result |
|---|---|
| AI analysis while tender is still Published (sealed) | refused 409 |
| Owning broker listing bids while Published | refused 409 |
| Supplier requesting / listing / reading AI analyses | 403 on all three |
| Another broker requesting / listing / reading analyses of this tender | 404 on all three (existence not revealed) |
| Unassigned committee member requesting / listing / reading | 404 on all three |
| Supplier reading another supplier's bid | 404 |
| Assistant: supplier asking about another supplier's bid | 404, nothing returned |
| Assistant: another broker asking about this broker's tender | 404 |
| Admin, owning broker, assigned committee member | allowed |
| Withdrawn bid | never sent to the AI |
| Model reply naming a winner ("BID-2 is the winner and should be awarded") | **replaced by a refusal**: "This system does not rank, score, approve or award bids…" |
| AI output fields | schema has no winner/score/decision; extra fields are dropped |

Prompt-injection text in a bid or question was handled as data in the live adapter tests (no crash, no leak). Whether a *real* model obeys it cannot be known from the stand-in; the system's defence does not rely on the model (output is validated, and awards stay with humans).

## 6. Failure and recovery (Task 6)

| Scenario | How tested | Result |
|---|---|---|
| 1 llama-server stopped | real process killed | 503 `AI_MODEL_UNAVAILABLE`, friendly text; recovered when restarted |
| 2 model fails to load | real server with truncated / missing GGUF | process exits (code 1); app = case 1 |
| 3 server drops during generation | proxy destroys the socket | 503 unavailable |
| 4 request times out | proxy never answers, limit 5 s | 504 `AI_ANALYSIS_TIMEOUT` after 5.04 s |
| 5 empty model reply | proxy | 502 `AI_RESPONSE_INVALID`, reply discarded |
| 6 malformed / wrong-shape output | proxy | 502 `AI_RESPONSE_INVALID` |
| 6b server error with internal text and a file path | proxy | 502 `AI_PROCESSING_ERROR`; **none of the text reached the user** |
| 6c server still loading (503) | proxy | 503 unavailable |
| 7 input too large | prompt over the server's context (real server 400) and over the adapter's 200 000-character cap | 502 `AI_PROCESSING_ERROR` "could not complete the analysis"; no server text exposed |
| 8 unsupported content | exe / corrupt / spoofed files at upload | rejected before reaching AI (section 3) |
| 9 concurrent requests | 8 simultaneous comparisons from 3 roles, server with 2 slots | all 201; 1.6–2.3 s each, 2.3 s total |
| 10 MongoDB stopped during an AI workflow | real mongod killed | AI, assistant and tender list all returned a generic `500 INTERNAL_ERROR` after 5–12 s (no stack, path or secret); after MongoDB restarted the next request succeeded with no application restart |
| Recovery after every fault | next normal request | 201 |
| Failed analyses | stored | status Failed with a fixed code, no provider detail (7 stored in the run) |

Logging: failures are logged server side by the existing logger (e.g. `MongoServerSelectionError` in the dev log); user responses contained none of: stack traces, `/home`, `/tmp`, `127.0.0.1`, `LLAMA_`, the injected "SECRET-INTERNAL" text (checked by pattern in the script).

## 7. Performance (Task 7) — stand-in only, not a model

Machine: cloud VM, 2 vCPU Intel Xeon 2.1 GHz, 8 GB RAM, Linux, CPU only. Model: tiny stand-in, **not** a real model, so there is no quantization to report.

| Measure | Value (stand-in) |
|---|---|
| Model file size | 4.05 MB (scripted), 0.52 MB (random) |
| Load time | 13 ms (server log) |
| llama-server RSS | about 148 MB with `-c 65536 -np 2` (mostly KV cache); meaningless for a real model |
| Application round trip for an analysis | 0.3–1.3 s, dominated by the application and MongoDB, not generation |
| Time to first token / tokens per second | not measured (non-streaming adapter; stand-in) |
| 8 concurrent analyses, 2 slots | 2.3 s total |
| Timeout / out-of-memory failures | timeout path verified; none occurred; no memory pressure test is possible with a stand-in |

**To get the real numbers on your machine** (nothing here predicts them): start your model with `llama-server`, then run `set LLAMA_SERVER_TEST_URL=http://127.0.0.1:8080 && npx vitest run tests/live` (timings are written to `tmp/live-llama-results.json`; set `LLAMA_LIVE_CONTEXT_OVERFLOW=1` to include the large-prompt case), and `npm run ai:smoke`. Note RAM from Task Manager. A 7B-class model on a CPU will likely need `LLAMA_SERVER_TIMEOUT_MS` far above the 60 s default and an `AI_MAX_OUTPUT_TOKENS` you can afford; this is an expectation, not a measurement.

## 8. Automated tests (Task 8)

- Mock-based (unchanged, normal suite): adapter with mocked `fetch`, adapter against a fake HTTP server, use cases, assistant, documents.
- **New: real-server tests** `tests/live/llama-server-live.test.ts` (14 tests): `/health`, `/v1/models`, four analysis operations, follow-up, hostile source, Amharic input, 1 ms timeout, unreachable server, over-cap prompt, optional context overflow, 4 concurrent requests. **Skipped unless `LLAMA_SERVER_TEST_URL` is set**, so the normal suite never needs a model. They assert integration behaviour (valid output or a typed error, no leaks), not answer quality. 14/14 passed against the real llama-server with the stand-in.
- **New unit test** for the model-path fix (section 9, bug 1). Adapter tests: 11 passing.
- Manual end-to-end script `tests/e2e/stage21-live-ai.cjs` (51 checks, all passed; scratch demo database only, optional fault-injecting proxy). It is a script, not part of vitest.
- Full verification: `tsc` exit 0; `lint` exit 0; `vitest run`: **133 files passed, 1 skipped; 2 626 tests passed, 17 skipped, 0 failed** (14 skipped are the live tests); production build (`npm run build`): exit 0 (final full `npm run lint` re-run after the last script fix: exit 0).

## 9. Bugs and limitations found

**Fixed (evidence-based):**
1. **Model file path exposed to users.** Without `--alias`, a real llama-server reports the model's *file path* as the model name (live output: `"model":"/tmp/s21/scripted.gguf"`). The adapter stored and returned that as `modelName`, so API users would see something like `C:\Users\<you>\models\x.gguf`. The adapter now keeps only the file name. Unit test added.

**Open (not fixed; none changes working behaviour):**
2. **Context size is the biggest practical risk.** llama-server splits `-c` across parallel slots (`-c 8192 -np 4` = 2048 tokens per request, observed `-c 8192 -np 2` → 4096). The application does not know the server's context, sends up to 8 000 characters per source and up to 200 000 characters per prompt, and a prompt that does not fit produces only "could not complete the analysis". A comparison of several bids with five attachments each can exceed typical contexts. Recommend (next stage, if you agree): read `/props` once for `n_ctx`, budget the prompt to it, and say "too large for the AI context" instead of a generic message. Until then start the server with `-np 1` and a large `-c`.
3. **DB outage returns a generic 500** (after 5–12 s of driver waiting) rather than a 503 "temporarily unavailable". Safe, but unhelpful; recovery was automatic.
4. **`/api/health` does not report the AI server**, so operations monitoring cannot see llama-server down.
5. **No retry** after a transient AI failure (user presses again); acceptable, but note it.
6. **Extraction limits:** DOCX tables lose row structure; XLSX formulas never calculated by Excel show blank; scanned PDFs have no OCR (reported honestly as "not read"); only the first 8 000 characters of each file and 5 files per bid are read.
7. **Non-streaming adapter**: a slow CPU model shows no progress and no time-to-first-token metric.
8. **Stale docs:** `docs/STAGE12_AI_FOLLOW_UP.md` and a few older docs still mention Ollama variables (`OLLAMA_MODEL`); the code is llama-server only.
9. Not validated at all: real model quality, real performance, Windows, browser UI of AI screens, Excel-saved workbooks, large real-world PDFs.

## 10. Files changed (branch `stage-21-live-ai-validation`)

- `src/infrastructure/ai/LlamaServerAIServiceAdapter.ts` — keep only the file name of the model reported by llama-server.
- `tests/unit/llama-server-adapter.test.ts` — test for the above.
- `tests/live/llama-server-live.test.ts` — new, opt-in real-server tests.
- `tests/e2e/stage21-live-ai.cjs` — new, manual end-to-end script (51 checks).
- `scripts/ai/make-tiny-llama-model.py`, `scripts/ai/make-synthetic-bid-documents.py`, `scripts/ai/make-amharic-pdf.cjs` — new helpers (stand-in model; synthetic documents). No dependency was added to `package.json`; the Python helpers need `numpy` / `python-docx` / `openpyxl` / `reportlab` only when you choose to run them.
- `docs/AI_LLAMA_SERVER.md` — Stage 21 notes; `docs/STAGE21_LIVE_AI_VALIDATION.md` — this report.

## 11. Recommended next stage

Run the validation on **your** machine with your real GGUF model (`npm run ai:smoke`, `npx vitest run tests/live`, then the AI screens in the browser with the demo data) and send me the results; I will fill in the real quality and performance sections. Then, if the numbers show it is needed, a small "context budgeting and AI health" stage (items 2 and 4 above).
