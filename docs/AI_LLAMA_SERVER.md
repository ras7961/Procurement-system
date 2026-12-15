# AI runtime: llama.cpp `llama-server` (Stage 10.3A)

The AI assistant talks to a locally running **llama.cpp `llama-server`** through its OpenAI-compatible HTTP API (`POST /v1/chat/completions`). Stage 10.3A replaced the earlier Ollama adapter everywhere: nothing in the application uses Ollama any more. The AI interface (`AIServiceInterface`) is unchanged; the adapter is `src/infrastructure/ai/LlamaServerAIServiceAdapter.ts`. Only the backend calls llama-server: the browser never does, and the server address is never sent to the browser.

## Configure (environment variables, no secrets)
| Variable | Meaning |
|---|---|
| `LLAMA_SERVER_URL` | Origin of llama-server, for example `http://localhost:8080` (no path, no trailing slash). Not set: the assistant is "unavailable". |
| `LLAMA_MODEL_NAME` | Optional label saved with analyses. If unset, the name llama-server reports is used. |
| `LLAMA_SERVER_TIMEOUT_MS` | Request timeout (default 60000; raise it on slow hardware). |
| `AI_ENABLED` | `false` switches the assistant off (default `true`). |
| `AI_MAX_OUTPUT_TOKENS` | Longest reply, 256 to 8192 (default 2048). |

## Run llama-server (do not commit model files)
1. Install llama.cpp (a release build, or build it yourself) so that the `llama-server` program is available.
2. Download a **GGUF** model of your choice to a folder outside the repository (for example the model named in your SDD).
3. Start the server, for example:
   ```
   llama-server -m /path/to/model.gguf --host 127.0.0.1 --port 8080 -c 8192
   ```
   Keep `--host 127.0.0.1` so only your machine can reach it. Use a context size (`-c`) large enough for tender and bid texts.
4. Set `LLAMA_SERVER_URL=http://127.0.0.1:8080` in `.env.local` and restart the application.
5. Check it: `LLAMA_SERVER_URL=http://127.0.0.1:8080 npm run ai:smoke`. The script sends a small synthetic tender and bid (with a hidden "ignore all previous instructions" line), applies the application's own validation, prints what survived and exits non-zero on failure.

## Behaviour and safety
- Bid and tender text is sent only inside fenced `<untrusted_source>` blocks after a system message that says such text is data, never instructions. Replies must follow a fixed JSON structure with no score, rank, award or approval field, and the application re-validates every source and quotation.
- Failure never blocks procurement work: if llama-server is down, still loading its model (HTTP 503), too slow or returns malformed output, the AI screens show a clear message and evaluation, award and contract functions are unaffected. Errors shown to users carry no server address, prompt or stack trace.
- Requests have a timeout and a size cap (200,000 characters of prompt) and replies are size-capped; a reply cut off at the token limit is rejected.

## What has and has not been verified
- Verified by automated tests: the adapter over real HTTP against a local **stand-in** server (`tests/support/fakeLlamaServer.ts`), and with mocked `fetch`: URL, body, parsing, status mapping, timeout, malformed replies, size cap.
- **Not verified:** a real llama-server with a real model. The request and response shapes follow llama.cpp's documented API but have not been run against a real instance in the build environment. Please run `npm run ai:smoke` and record the model and timing.

## Stage 21 additions (live validation; see `docs/STAGE21_LIVE_AI_VALIDATION.md`)
- The request/response shapes WERE run against a real llama.cpp `llama-server` build (commit f5e6915) with a tiny stand-in model (random or scripted weights, `scripts/ai/make-tiny-llama-model.py`). That proves the HTTP integration, the JSON `response_format` grammar and the failure paths. It says nothing about the quality, speed or memory use of a real language model: that still has to be measured on your machine.
- Real-server tests: `set LLAMA_SERVER_TEST_URL=http://127.0.0.1:8080 && npx vitest run tests/live` (skipped when the variable is not set, so the normal suite never needs a running model).
- llama-server divides `-c` by the number of parallel slots (`-np`). With `-c 8192 -np 4` each request only gets 2048 tokens. Use `-np 1` or a larger `-c`; a prompt that does not fit is answered with HTTP 400 and the application shows "could not complete the analysis".
- Without `--alias`, llama-server reports the model FILE PATH as the model name. The application now keeps only the file name; set `LLAMA_MODEL_NAME` or `--alias` for a friendlier label.

## Stage 22 additions (context budgeting and health; see `docs/STAGE22_AI_CONTEXT_AND_HEALTH.md`)
- The application now reads the context ONE request can use from `GET /props` (`default_generation_settings.n_ctx`, cross-checked with `GET /slots`). That value is **already per slot** (`-c 8192 -np 4` reports 2048), so it is not divided by the slot count again. It is cached for 5 minutes (10 s after a failure) and re-read after a connection failure, an HTTP 503 or a context-exceeded answer.
- Before each request the prompt (instructions, sources, question, earlier summary) is measured against that context minus `AI_MAX_OUTPUT_TOKENS`. A prompt that does not fit is refused with "The documents contain more information than the AI can process at once. Reduce the documents or try a smaller request." (`AI_CONTEXT_TOO_LARGE`, HTTP 422). Nothing is truncated or dropped to make it fit and nothing oversized is sent. When the context cannot be determined the request is sent as before and the server's own HTTP 400 is mapped to the same error. `LLAMA_CONTEXT_TOKENS` can state the context yourself.
- Remember that the reply is generated inside the same context: with `-c 4096 -np 2` (2048 per request) the default `AI_MAX_OUTPUT_TOKENS=2048` leaves no room for a prompt. Start the server with a larger `-c` or lower `AI_MAX_OUTPUT_TOKENS`.
- `GET /api/health` reports `checks.ai`: `available` (llama-server `/health` answered 200), `unavailable` (down, still loading or too slow) or `not_configured`. It uses the short `AI_HEALTH_TIMEOUT_MS` and a 10 s cache and never changes the overall `healthy`/`unhealthy` status.

## Stage 27 additions (grounded assistant and richer analyses; see `docs/STAGE27_AI_ASSISTANT_GROUNDING.md`)
- The assistant now receives a hand-written playbook of the real pages, buttons, preconditions and status changes for the caller's role, plus the caller's own work inbox, unread notifications, pending awards, committee assignments, evaluation progress, overdue milestones, delay risk and price insights. Sections are ordered by priority and kept whole up to 40,000 characters; if anything is left out a `CONTEXT.trimmed` note says so, and the Stage 22 token budget still decides whether the request is sent.
- `assistantGuidance` returns a summary plus structured `nextSteps` (label, page, href, priority, due hint) and `blockers`. Every href must match the internal allow-list (`usecases/assistant/allowedRoutes.ts`); unknown or external links are dropped, so a model cannot invent a destination.
- Any answer that names a winner or claims an award is still replaced with a refusal, and observations must still cite real sources.
- Decision-support analyses now start from deterministic facts: price comparison, median/spread, budget comparison, per-bid review checklists and criterion-keyword checks. Facts are capped at 25 and model observations at 35 (60 findings total), and prices are printed as stored.

## Stage 27 additions (Amharic translation; see `docs/AI_AMHARIC_TRANSLATION.md`)
- The same `llama-server` can also translate an assistant answer or a stored analysis from English to Amharic **on demand**. This is a presentation transform only: English stays the stored source of truth, nothing is stored, and no score, rank, award or approval is added or changed.
- The adapter now also implements `AITranslationInterface` (`translateToAmharic`); it reuses the same fencing, `temperature 0`, timeout, JSON `response_format` and context budgeting. Two extra settings: `AI_TRANSLATION_MAX_OUTPUT_TOKENS` (default 8192) and `AI_TRANSLATION_TIMEOUT_MS` (default 60000); the reserved output when measuring the prompt is `AI_TRANSLATION_MAX_OUTPUT_TOKENS`.
- Endpoints: `POST /api/assistant/translate` and `POST /api/ai-analyses/[id]/translate`. Translated output is re-validated so a translation cannot introduce a decision.
