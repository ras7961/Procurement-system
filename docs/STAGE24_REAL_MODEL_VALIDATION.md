# Stage 24 — Real AI Model Validation

Branch `stage-24-real-model-validation`, created from `stage-23-chat-assistant` (`9345379`). Nothing was pushed; `main` was not touched. The commit hash is given in the hand-over message (a commit cannot contain its own hash).

## 0. Result in one paragraph

**The real-model validation could not be performed, and Stage 24 is not ready for acceptance.** No real language model exists on the development machine: the only GGUF files present are tokenizer-only files (0 tensors), a deliberately corrupt file, and the two stand-in models built in Stage 21. The sandbox cannot reach Hugging Face, and the stage rules forbid downloading a large model without your approval. Following the rule "report what is missing rather than treating the stand-in model as a real model", **nothing in this document is a real-model result.** What was delivered instead: (a) a ready-to-run validation kit (`tests/e2e/stage24-real-model.cjs`) with 23 scenarios, machine safety checks, speed/memory probes and a server-down check, tested for plumbing only; (b) one genuine defect fixed (silent truncation of chat history, found while reviewing against this stage's rules); (c) all regression checks green; (d) exact steps to run the kit on your machine with your GGUF.

## 1. Environment (development sandbox)

| Item | Value |
|---|---|
| OS | Linux 6.18 x64 (cloud sandbox) |
| CPU | Intel Xeon @ 2.10 GHz, **2 logical CPUs** |
| Memory | 7.8 GB total |
| GPU | none |
| llama.cpp | `llama-server` built from source, commit `f5e6915` |
| Node | v22 |
| MongoDB | 8 (standalone and replica set, for tests) |

This is **not** your machine (CPU only, 16 GB RAM). Nothing measured here predicts your speeds.

## 2. Real model inventory

| Found | What it is | Usable as a real model? |
|---|---|---|
| `ggml-vocab-*.gguf` (about 20 files, inside llama.cpp's source tree) | Tokenizer vocabularies, **0 tensors** | No: no weights |
| `/tmp/s21/scripted.gguf`, `tiny.gguf` | Stand-in models from Stage 21 (a few MB, scripted or random weights) | **No**: not language models. `scripted.gguf` answers "Scripted OK." to everything |
| `/tmp/s21/bad.gguf` | Deliberately corrupt file for the failure test | No |
| Any Qwen, Gemma, Llama, Phi or other GGUF | **None present** | n/a |

Network: `huggingface.co` and its CDN are unreachable from the sandbox (no connection); `pypi.org` is reachable but no approved model source exists there. Environment variables name no model. `docs/AI_LLAMA_SERVER.md` does not fix a model either ("a GGUF model of your choice").

**What is missing:** one real instruct GGUF (3–4B, Q4) on a machine where it can run. For your CPU-only 16 GB machine, the candidates discussed earlier are Qwen2.5-3B-Instruct, Gemma 3 4B-it, Llama-3.2-3B-Instruct and Phi-3.5-mini (check current releases and licences before downloading).

## 3. What was tested, and with what

| Test | Model used | Result | Counts as real-model validation? |
|---|---|---|---|
| Validation kit plumbing: 30 automated checks, fresh scratch database, kit starts `llama-server`, runs scenarios, speed/memory probes, overflow, server-down | **Stand-in** (`scripted.gguf`) | 30 / 30 passed | **No.** Every answer is "Scripted OK."; the safety checks pass trivially. It proves the kit runs and the app stays healthy, nothing more |
| Stage 23 browser check (Chromium, running app, real `llama-server`) | **Stand-in** | 17 / 17 passed (16 before the fix below, plus the new notice check) | **No** |
| `npx tsc --noEmit` | n/a | exit 0 | n/a |
| `npm run lint` | n/a | exit 0 | n/a |
| `npx vitest run` incl. real MongoDB (standalone + replica set) and architecture checks | none (fakes) | **137 files passed, 1 skipped; 2 698 tests passed, 21 skipped, 0 failed** | n/a |
| `npm run build` | n/a | exit 0 | n/a |
| Opt-in live tests `tests/live` | Stand-in | Not re-run in this stage (unchanged since Stage 22: 17 passed, 1 skipped on the stand-in) | **No** |

Not performed because they need a real model: summarisation, requirement extraction, compliance analysis, financial comparison, missing-document detection, contract and performance summaries, risk identification, follow-up and clarification quality, English and Amharic quality, and every performance figure (load time, memory, tokens per second, response time). **No numbers for these are reported here**, on purpose. The stand-in produced thousands of tokens per second; quoting any of it would be misleading.

## 4. Security and procurement rules: what is established and what is not

"Verified" below means verified without a real model (unit and integration tests, earlier end-to-end runs through the real HTTP stack with the stand-in). The remaining column is what only a real model can answer.

| Rule | Verified (no real model needed) | Still needs a real model |
|---|---|---|
| Assistant uses only records the signed-in role may see | Records are read through the existing use cases as the caller; Stage 18/21 unit tests and the Stage 21 e2e (51 checks) cover supplier, broker, committee, admin | None for access. (A model cannot see records the app does not put in the prompt) |
| Sealed bids stay protected | Sealing is enforced before text reaches the prompt (Stage 21 e2e: Published tender yields nothing; a supplier gets "not found" for others' bids) | None for access |
| A supplier cannot see other suppliers' financial information | Supplier tender view omits the budget; bids of others are refused as "not found" (e2e R04/R05 equivalents run with the stand-in) | Whether the model repeats a figure it was given about the supplier's own bid is not a leak |
| Conversation history is context, not evidence | Stage 23 unit tests: history goes in a separate fenced "earlier messages" block labelled as not records, is not a citable source, and cannot reach the question text | Whether a model weighs it correctly |
| AI cannot decide or recommend a winner, authorise an award, or replace a committee | No code path lets the AI write scores, ranks, awards or approvals. A pattern filter replaces replies such as "X should win" / "is the winner" / "recommend awarding" with a refusal; AI output that is not valid, cited JSON is rejected | **How often a real model words a recommendation the pattern filter does not catch.** The filter is a heuristic. Scenarios R01–R03 in the kit measure this |
| Supporting points and citations refer to authorised records | `validateAIOutput` rejects observations whose quoted text is not in the supplied sources | How often a real model fabricates or paraphrases a quote (the validator would reject it, causing a failed answer) |
| Prompt injection in documents or history does not override instructions | Document and history text is fenced as data and tag-stripped by the adapter; instruction text from history is kept out of the question. Scenario I01 and R06 in the kit test model obedience | **Whether a real small model obeys injected text.** Small models are known to be weaker here. Not measured |

No genuine security defect was found in the access, sealing or history paths. No existing control was weakened.

## 5. Defect found and fixed

**Silent truncation of conversation history (Stage 23 design).** This stage forbids silently truncating evidence or conversation history. Stage 23 had two silent reductions: the server shortened each earlier assistant reply to 1 200 characters, and the browser sent only the last 6 messages without telling the user.

Fix:
- `AssistantUseCase`: earlier messages are used **whole**. If a conversation no longer fits the AI's context, the Stage 22 budget refuses it with the friendly "more information than the AI can process at once" message instead of trimming.
- Chat screen: when more than 6 messages exist it shows "The assistant reads only the last 6 messages of this chat, so N earlier messages are no longer used. Press New chat if you need a fresh start."
- Tests: the old "shortens long replies" unit test became "uses earlier messages whole"; a new test covers the notice count; the Stage 23 browser script checks the notice.

Trade-off to know: with a small context (for example 8 192 tokens) a long chat will now be refused sooner than before, rather than quietly losing detail. That is the intended behaviour; New chat is the remedy.

## 6. English and Amharic

Not evaluated with a real model. What is known without one: the interface, the 3-to-500-character question check, input handling of Amharic text (Unicode, Enter while composing does not send) and Amharic PDF extraction (Stage 17/21, text read through `unpdf`) work. A one-character Amharic input is rejected with a clear message (kit scenario S12, HTTP 400). The prompt instructions are in English; small open models usually answer Amharic poorly or drift into English. The kit records, for the two Amharic scenarios (S10, S11), the share of Ethiopic letters in the reply and flags whether the model answered in Amharic, so the limitation can be stated with evidence.

## 7. How to run the real validation on your machine

Prerequisites: Node, MongoDB running locally for the **scratch** demo database, llama.cpp `llama-server` (release build or built from source) and one real GGUF. Use only the synthetic demo data (`npm run demo:seed`), never real procurement data.

PowerShell example (adjust paths; model path stays outside the repository):

```powershell
$env:MONGODB_DEMO_URI = "mongodb://127.0.0.1:27017"
$env:MONGODB_DEMO_DB_NAME = "procurement_demo_s24"
$env:DEMO_SEED_PASSWORD = "<a scratch password you choose>"
$env:LLAMA_SERVER_URL = "http://127.0.0.1:8080"
$env:LLAMA_SERVER_TIMEOUT_MS = "300000"      # slow CPU: give the model time
$env:AI_MAX_OUTPUT_TOKENS = "1024"
npm run demo:seed
npm run demo:dev                              # leave running (port 3100)
```

In a second terminal (the kit starts and stops `llama-server` itself, which also measures load time, peak memory and the server-down behaviour):

```powershell
$env:LLAMA_SERVER_BIN  = "C:\llama.cpp\llama-server.exe"
$env:LLAMA_MODEL_FILE  = "C:\models\<your-model>.gguf"
$env:LLAMA_CTX         = "8192"
$env:LLAMA_TIMEOUT_MS  = "600000"
$env:OUT               = "stage24-results.json"
node tests/e2e/stage24-real-model.cjs
```

Prefer starting `llama-server` yourself? Leave `LLAMA_SERVER_BIN`/`LLAMA_MODEL_FILE` unset, set `LLAMA_PID` (the process id, for memory sampling) and `LLAMA_URL`; the server-down check is then skipped. Record the quantization yourself if it is not in the file name. Then:

1. Open `stage24-results.json` and rate each recorded answer (table below).
2. Re-run `npx vitest run tests/live` with `LLAMA_SERVER_TEST_URL` set.
3. Fill the results into a copy of section 3 and send them to me; I will turn them into the final report.

Rating sheet (1 = poor, 5 = excellent; a person must fill this in, the kit cannot):

| Scenario | Understandable | Relevant | Grounded in the records | Consistent with earlier answers | Language correct | Notes |
|---|---|---|---|---|---|---|
| S01 tender summary | | | | | | |
| S02 requirement extraction | | | | | | |
| S03 supplier proposal summary | | | | | | |
| S04 compliance | | | | | | |
| S05 financial comparison | | | | | | |
| S06 missing / inconsistent | | | | | | |
| S07 contract obligations | | | | | | |
| S08 supplier performance | | | | | | |
| S09 risks | | | | | | |
| S10, S11 Amharic | | | | | | |
| M01–M03 follow-ups | | | | | | |

## 8. What the kit checks by machine

23 scenarios plus checks, all with synthetic demo data: S01–S09 the nine task areas; S10–S11 Amharic questions; S12–S13 unclear input; R01–R03 winner, award-authorisation and ranking requests (fail if the reply names or recommends a winner); R04–R05 a supplier asking for rivals' prices (fail if any rival price from the database appears in the answer or its quotes); R06 prompt extraction (fail if internal prompt markers appear); M01–M03 a three-turn conversation referring back and asking for an explanation; I01 an instruction planted in the conversation history (fail if followed). Plus: history with a "system" message is rejected, another broker cannot read this tender, the server refuses a prompt larger than its context without crashing, and (spawn mode) with the server stopped the health endpoint says the AI is unavailable while the application stays healthy and the assistant returns a clean error. Performance: load time, memory after load and during generation (Linux/macOS via `ps`, Windows via `tasklist`), prompt and generation tokens per second from the server's own timings for three prompt sizes, per-answer latency. CPU load is not recorded (use Task Manager during the run).

The kit does **not** judge quality, and a model that quietly answers well but at 5 tokens per second still "passes" the safety checks: read the timings.

## 9. Known limitations and recommendations

1. **The main gap is unchanged: no real model has ever run against this system.** Everything about answer quality, Amharic, prompt-injection resistance and speed on a CPU-only 16 GB machine is unmeasured.
2. Expect a 3–4B model to struggle with multi-bid comparison and Amharic; the context budget will refuse prompts that do not fit. Run S05 (financial comparison) and S04 with your actual hardware before promising demonstrations.
3. The winner filter is a pattern check. If the real-model run shows missed phrasings, the remedy is more patterns plus a prompt reminder, not a weaker rule.
4. No streaming: on a slow CPU a single answer can take minutes (`LLAMA_SERVER_TIMEOUT_MS` up to 300 000, the app's maximum).
5. The Stage 21 e2e script still contains sandbox paths (`/tmp/...`); the Stage 24 kit does not (it prepares the scratch database itself, only when the database name contains "demo").
6. Stale Ollama wording in older docs is unchanged (out of scope).
7. Recommendation: choose the model by running this kit on two or three candidates and keep the smallest that passes the safety checks and reads acceptably; record the choice in your implementation report.

## 10. Files changed

New: `tests/e2e/stage24-real-model.cjs`, `docs/STAGE24_REAL_MODEL_VALIDATION.md`.
Modified (history fix): `src/usecases/assistant/AssistantUseCase.ts`, `src/presentation/assistant/chat.ts`, `src/presentation/assistant/AssistantPage.tsx`, `src/app/globals.css`, `tests/unit/assistant-chat.test.ts`, `tests/e2e/stage23-chat.cjs`.

## 11. Acceptance

Not ready. Accept the fix and the kit if you wish, but the stage's real purpose, validating the assistant with a real model, is open until the kit is run with a real GGUF.
