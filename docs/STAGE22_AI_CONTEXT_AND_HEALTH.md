# Stage 22 — AI Context Budgeting and Health Monitoring

Branch `stage-22-ai-context-and-health`, created from `stage-21-live-ai-validation` (`c92adeb`). Nothing was pushed; `main` was not touched. The commit hash of this stage is given in the hand-over message (a commit cannot contain its own hash); `git log -1 stage-22-ai-context-and-health` shows it.

**Read this first.** Everything here was exercised against a real llama.cpp `llama-server` (build `b1-f5e6915`) loaded with a **tiny stand-in model** (scripted or random weights, built by `scripts/ai/make-tiny-llama-model.py`), not a real language model. That is enough to prove how the server reports its context, how it refuses an oversized prompt, and how `/health`, `/props`, `/slots` and `/tokenize` behave. It says nothing about the answer quality or speed of a real model, and the stand-in's tokenizer (about one token per byte) is not a real tokenizer. The token **estimate** is a conservative heuristic (see section 2), not a measured property of any particular model.

## 1. Changes implemented

| Area | Change |
|---|---|
| Context discovery | New `LlamaServerStatus` (`src/infrastructure/ai`). Reads `GET /props` (`default_generation_settings.n_ctx`), cross-checks `GET /slots`, validates and caches the result. |
| Prompt budgeting | `LlamaServerAIServiceAdapter` measures the whole prompt (system instructions, sources, question, earlier summary) against `context − AI_MAX_OUTPUT_TOKENS` before sending. Pure helpers in `contextBudget.ts`. |
| Typed error | New `AIContextExceededException` (code `AI_CONTEXT_TOO_LARGE`, HTTP 422). Treated as a safe AI error, stored as a `Failed` analysis with that code, shown with the friendly message. |
| Health | `GET /api/health` gains `checks.ai` (`available` / `unavailable` / `not_configured`), probing llama-server `/health` with a short timeout and a 10 s cache. |
| Settings | `AI_HEALTH_TIMEOUT_MS` (default 2000, 200–10000) and optional `LLAMA_CONTEXT_TOKENS` (512–2 097 152). Both documented in the README. |
| UI | A failed analysis with code `AI_CONTEXT_TOO_LARGE` shows the friendly message instead of "did not complete (code)". |

No new dependency, no new role or permission, no change to authentication, sealed-bid rules, source limits or AI output validation. The AI still only describes and cites; it cannot score, rank or award.

Architecture: all llama.cpp-specific code stays in `infrastructure/ai`. The health use case depends only on the existing `SystemHealthProbe` port (one new method, `checkAi`); `SystemHealthProbeAdapter` receives the status client through an optional structural parameter. The container builds one `LlamaServerStatus` and shares it between the adapter and the probe, so `/props` and `/health` are each cached once.

## 2. Context calculation and fallback behaviour

### What llama-server reports (observed on the real server)

| Start options | `/props` `default_generation_settings.n_ctx` | `/props` `total_slots` | `/slots[].n_ctx` |
|---|---|---|---|
| `-c 8192 -np 1` | 8192 | 1 | 8192 |
| `-c 8192 -np 2` | 4096 | 2 | 4096, 4096 |
| `-c 8192 -np 4` | 2048 | 4 | 2048 ×4 |

`n_ctx` in `/props` is **already the context of one slot**, i.e. what one request can use. Dividing it by `total_slots` again would halve the budget for nothing, so it is used as reported. Because a different build could report the total instead, `/slots` is also read when available and the **smaller** per-slot value wins. The server's own refusal confirms the number: with `-c 4096 -np 2` an oversized prompt was answered `HTTP 400 … exceeds the available context size (2048 tokens)`, type `exceed_context_size_error`.

### The budget

```
context   = min(per-request context from /props and /slots, LLAMA_CONTEXT_TOKENS if set)
budget    = context − AI_MAX_OUTPUT_TOKENS          (the reply is generated inside the same window)
estimate  = Σ over messages (ASCII chars / 3 + non-ASCII chars × 1.5 + 32) + 128
```

- The estimate is deliberately high. English is about 4 characters per token, so 3 over-counts; non-ASCII scripts such as Amharic are counted at 1.5 tokens per character. Over-estimating can only cost one extra probe; under-estimating would let an oversized prompt through.
- If the estimate is over budget, the exact count is requested from `POST /tokenize`, and only if that also does not fit is the request refused. If `/tokenize` is unavailable the estimate decides.
- A prompt that fits is sent **whole**. There is no truncation, dropping of sources, or summarising at this stage. (The existing, pre-Stage-22 per-source cap of 8 000 characters with its visible `[truncated]` marker, the 5-files-per-bid limit and the "files not analysed" notice are unchanged.)
- A context smaller than the reserved output leaves a budget of 0, so the request is refused. Practical consequence: with `-c 4096 -np 2` (2048 per request) the default `AI_MAX_OUTPUT_TOKENS=2048` allows no prompt at all. Start the server with a larger `-c` or lower `AI_MAX_OUTPUT_TOKENS`.
- The adapter's existing 200 000-character prompt cap now raises the same typed error instead of the generic "could not complete" one.

### Cache and refresh

| Situation | Behaviour |
|---|---|
| Successful discovery | Cached 5 minutes; concurrent requests share one probe. |
| Failed discovery (error, malformed, missing) | Remembered 10 seconds, so a broken `/props` cannot add a probe timeout to every request. |
| Connection failure, HTTP 502/503, or a context-exceeded answer | Cache dropped; the next request measures again (this is what a restart looks like). |
| `LLAMA_SERVER_URL` changes | Cache keyed by URL; a different URL is never answered from the old cache. |
| Server restarted with a **smaller** context | First oversized request is refused by the server (400) and mapped to the typed error; the cache is dropped; the following request is budgeted correctly. Verified live (section 4). |
| Server restarted with a **larger** context | Stays on the old, smaller value until the cache expires (at most 5 minutes). Safe; it only under-uses the server. |

### Unknown context (fallback)

The context is "unknown" when `/props` is unreachable, times out, returns malformed JSON, omits `n_ctx`, or reports an implausible number (< 64, > 16 777 216, non-integer). Nothing is invented. Then:

1. If `LLAMA_CONTEXT_TOKENS` is set, it is used (the operator states the context).
2. Otherwise the request is **sent unbudgeted** and the server's own HTTP 400 (`exceed_context_size_error`) is mapped to the same typed error and friendly message. Failing closed was rejected because it would disable the AI whenever `/props` is blocked by a proxy. This is the one case where an oversized prompt can reach the server; it is refused there, never truncated.

User-facing text never contains token counts, URLs, model paths or server text; the numbers go into the exception `details`, which are logged only.

## 3. Health endpoint

`GET /api/health` keeps its behaviour: `200` when configuration is valid and MongoDB is up, `503` otherwise. The AI status is informational and **never** changes that outcome. The AI is probed even when the database is down.

Probe: `GET {LLAMA_SERVER_URL}/health`, `AI_HEALTH_TIMEOUT_MS` timeout, result cached 10 s (concurrent calls share one probe), `200` ⇒ available, anything else (including `503` while the model loads) ⇒ unavailable. No latency field when unavailable. Responses contain no model path, server text, URL or error.

Real responses captured from the running app (demo database, stand-in model):

AI server up:
```json
{"status":"healthy","timestamp":"2026-12-04T04:53:18.122Z","environment":"development","checks":{"application":"up","configuration":{"valid":true,"issues":[]},"database":{"status":"up","latencyMs":1},"ai":{"status":"available","latencyMs":3}}}   HTTP 200
```
AI server stopped (database still up, application still healthy):
```json
{"status":"healthy","timestamp":"2026-12-04T04:53:29.248Z","environment":"development","checks":{"application":"up","configuration":{"valid":true,"issues":[]},"database":{"status":"up","latencyMs":1},"ai":{"status":"unavailable"}}}   HTTP 200
```
`LLAMA_SERVER_URL` not set (or `AI_ENABLED=false`):
```json
{"status":"healthy", …,"checks":{"application":"up","configuration":{"valid":true,"issues":[]},"database":{"status":"up","latencyMs":1},"ai":{"status":"not_configured"}}}   HTTP 200
```
AI server that accepts the connection but never answers, `AI_HEALTH_TIMEOUT_MS=500`: `ai: {"status":"unavailable"}`, HTTP 200, measured response time 0.51 s.

Behaviour change to be aware of: `checks.ai` is a new field in the report, and the `SystemHealthProbe` port has a new required method `checkAi`. Consumers that read only `status`, `checks.database` or `checks.configuration` are unaffected.

## 4. Tests performed and exact results

All figures are from this stage's runs on the sandbox (Linux), in this order.

| Check | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npm run lint` (full) | exit 0 |
| `npx vitest run` with real MongoDB (standalone `:27118` and replica set `:27111`, mongod 8) | **136 files passed, 1 skipped; 2 688 tests passed, 21 skipped, 0 failed** (3 skipped as before + 18 opt-in live tests) |
| `npm run build` (production) | exit 0 |
| Architecture checks (`tests/architecture`, part of the vitest run) | passed |
| Live tests, `LLAMA_SERVER_TEST_URL` set, real `llama-server` `-c 4096 -np 2`, scripted stand-in model | **17 passed, 1 skipped (the opt-in huge-prompt test), 0 failed** |
| Manual e2e (`tests/e2e/stage21-live-ai.cjs`), Stage 21 regression through the logging proxy to a real `llama-server` (`-c 16384 -np 1`) | **51 / 51 passed** |

Stage 22 automated tests, by area (mocked and in-process unless stated):

- **Context discovery** (`tests/unit/llama-server-status.test.ts`, 20): valid `/props`; per-slot value not divided again; smaller `/slots` value wins; `/slots` absent; missing, malformed, wrongly typed, negative, zero, tiny, fractional and huge `n_ctx` all give "unknown"; HTTP error, 404, connection error and abort give "unknown"; operator cap lowers a value and is the fallback; not configured / disabled makes no request; unreadable settings do not throw; single `/props` call for many and for concurrent requests; refresh after the TTL; refresh after `invalidate()`; short failure cache then recovery; URL change drops the cache; connection failure invalidates; `/tokenize`; health available / 503 / 500 / refused / aborted / not configured / cached and re-checked / no leakage.
- **Budget helpers** (`tests/unit/context-budget.test.ts`, 4).
- **Prompt budgeting** (`tests/unit/ai-context-budgeting.test.ts`, 15): fits; exceeds (typed error, friendly message, HTTP 422, nothing sent); output-token reservation (same prompt fits with 512 reserved, refused with 4096); context smaller than reserved output; exact count rescues an over-estimate; exact count also over budget; ten large bids refused whole, nothing dropped; a fitting prompt arrives complete, in order, without `[truncated]`; follow-up question and earlier summary counted; unknown context sends unbudgeted and maps the server's 400; `LLAMA_CONTEXT_TOKENS` as fallback and as cap; Amharic measured conservatively; refusal drops the cache and an unrelated 400 stays a processing error; no numbers, paths or URLs in the message.
- **Over real HTTP against the local stand-in server** (`tests/integration/llama-server-http-adapter.test.ts`, +9): `/props` + `/slots` discovery and local refusal; one `/props` call for two analyses; missing and malformed `/props`; the server's `exceed_context_size_error`; `/tokenize` tie-break; health available / 503 / not configured; **probe timeout** (a server delaying 3 s is reported unavailable in under 2 s with a 300 ms probe timeout); connection refused; the model path in `/props` never returned.
- **Health** (`tests/unit/health.test.ts`, +8): AI available; not configured; unavailable leaves the application healthy and `200`; database down with AI available (independent); AI checked when configuration is invalid; throwing probe becomes unavailable without leakage; probe adapter behaviour; the real container reports `not_configured` and `unavailable` (unreachable server). All pre-existing health tests still pass; the one exact-shape assertion and the probe test helper were extended for the new field.
- **Configuration** (`tests/unit/ai-configuration.test.ts`): new settings, defaults, and rejection of out-of-range values.
- **Use case** (`tests/unit/ai-decision-support.test.ts`): a context error is stored as a `Failed` analysis with `AI_CONTEXT_TOO_LARGE`, returned as HTTP 422 with the safe message, and does not block the next analysis.
- **Live** (`tests/live/llama-server-live.test.ts`, +4, opt-in): discovered context equals `/props` (2048 for `-c 4096 -np 2`) and equals the slot count reported; `/health` available; an oversized prompt refused locally with the exact friendly message; with `/props`, `/slots` and `/tokenize` blocked, the real server's own 400 is mapped to the same error; a fitting prompt is answered. One older live test (the timeout test) asked for 2 048 output tokens on a 2 048-token slot, which is now (correctly) refused by the budget; it now uses 256.

Manual checks on the running application (demo database, real llama-server, stand-in model):

| Step | Result |
|---|---|
| Bid comparison, server `-c 16384` | `201`, analysis Completed |
| Server restarted with `-c 4096` while the app still had 16384 cached | first request: `422 AI_CONTEXT_TOO_LARGE` (the server's own 400 mapped) with the friendly message |
| Next request | `422 AI_CONTEXT_TOO_LARGE` from the local budget (re-discovered 4096 minus 2048 output) |
| Server restarted with `-c 32768` | `201`, Completed (old, smaller cache value still in use: safe) |
| Responses scanned for paths, token counts, `n_ctx`, loopback address | none found; the only match is the model **file name** in the analysis record (`scripted.gguf`), which is the Stage 21 behaviour |

## 5. Remaining limitations

1. **No real language model was used.** Real answer quality, real tokenizer ratios, speed and memory are unvalidated. The estimator ratios (1/3 token per ASCII character, 1.5 per non-ASCII character) are conservative assumptions, not measurements; the `/tokenize` tie-break and the server's 400 are the safety nets. Please run `tests/live` and a few real analyses with your GGUF and record the results.
2. With an unknown context the request is sent unbudgeted (section 2). Set `LLAMA_CONTEXT_TOKENS` if your deployment hides `/props`.
3. The check uses the chat prompt text only. The server's chat template adds a few tokens that are covered by the fixed margin (160 tokens plus 32 per message), not measured per model.
4. A prompt that is too big is refused, not reduced. The reviewer must reduce the bid documents or ask for a smaller request. There is no automatic splitting or map-reduce summarisation; that would be a feature and a design decision (it risks changing the meaning of evidence).
5. After a server restart with a larger context, the app keeps the smaller value for up to 5 minutes.
6. `/api/health` is public and unauthenticated by design. It now reveals whether an AI server is configured and answering (`available` / `unavailable` / `not_configured`), but nothing more; it does not reveal context size, model or URL.
7. Health availability means "llama-server's `/health` answers 200". It does not run a generation, so a model that loads but misbehaves is still reported available.
8. Not validated: Windows, the browser UI (the new failure message is a one-line change in `EvaluationScreens.tsx`, covered by type-check and build only; no Playwright run), and load behaviour with many parallel slots.
9. The stale Ollama wording in older documents (Stage 19 finding D9) is unchanged, as out of scope.

## 6. Files changed

Source:
- `src/infrastructure/ai/LlamaServerStatus.ts` (new), `src/infrastructure/ai/contextBudget.ts` (new), `src/infrastructure/ai/LlamaServerAIServiceAdapter.ts`
- `src/entities/exceptions/AIExceptions.ts`, `src/entities/exceptions/index.ts`
- `src/usecases/ai/AIDecisionSupportUseCase.ts` (failure-code list), `src/usecases/health/CheckSystemHealthUseCase.ts`
- `src/interfaces/services/SystemHealthProbe.ts`, `src/services/SystemHealthProbeAdapter.ts`, `src/shared/types/health.ts`
- `src/infrastructure/configuration/EnvironmentConfiguration.ts`, `src/infrastructure/container.ts`
- `src/presentation/evaluation/EvaluationScreens.tsx`

Tests: `tests/unit/llama-server-status.test.ts`, `tests/unit/ai-context-budgeting.test.ts`, `tests/unit/context-budget.test.ts` (new); `tests/unit/health.test.ts`, `tests/unit/ai-configuration.test.ts`, `tests/unit/ai-decision-support.test.ts`, `tests/unit/llama-server-adapter.test.ts`, `tests/integration/llama-server-http-adapter.test.ts`, `tests/live/llama-server-live.test.ts`, `tests/support/fakeLlamaServer.ts`.

Docs: `docs/STAGE22_AI_CONTEXT_AND_HEALTH.md` (new), `docs/AI_LLAMA_SERVER.md` (appended "Stage 22 additions"), `README.md` (health sentence and two settings). Older stage reports are untouched; the Stage 21 report's statement that "the application does not know the server's context" and that `/api/health` does not report the AI is superseded by this report.

## 7. Commit

Branch `stage-22-ai-context-and-health`, one local commit on top of `c92adeb`. Not pushed.
