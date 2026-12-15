# Amharic translation of AI decision support (Stage 27)

The AI assistant and AI analysis results are produced in **English**. Users can ask for an **Amharic (አማርኛ)** version **on demand**, from the same local llama.cpp `llama-server` that answers the English request. Translation is a **presentation transform**: English is the stored source of truth and is never replaced. Nothing is saved server-side; if the translation and the English original ever differ, the **English original is authoritative**.

This feature does **not** migrate the AI to a cloud provider and does not change the existing `AIServiceInterface`. The adapter now implements a second, separate interface, `AITranslationInterface`.

## Where it is available

| Screen | What is translated |
|---|---|
| Assistant chat (`/assistant`) | The text of an assistant answer, via a `አማርኛ` / `English` toggle on each answer. Answers are not stored, so the browser sends the text back. |
| AI analysis card (evaluation screens) | The summary, recommendation, AI observation statements and the stored follow-up answers of one analysis, via one `አማርኛ` / `English` toggle. |

The facets computed by the system (extracted facts, scores, counts) are not translated: they are not AI prose.

## API

Both endpoints are `POST`, require the same session and origin (`APP_ORIGIN`) checks as the rest of the API, and return the standard `{ success, data, message }` envelope with `Cache-Control: no-store`.

### `POST /api/assistant/translate`
Permission: `tender:read` (held by all four roles) and a role that has a guide.
Request: `{ "text": "<the assistant answer, 1 to 3000 characters>" }`.
Response `data`: `{ "amharic": "<translation>", "notice": "<disclaimer>" }`.

### `POST /api/ai-analyses/[id]/translate`
Permission: the same rules as reading the analysis (`AIDecisionSupportUseCase.getAnalysis`); an analysis the caller may not see answers **not found**. No request body.
Response `data`: `{ "translation": { "analysisId", "summary", "recommendation", "observations": string[], "followUps": [{ "followUpId", "answer" }], "notice" } }`.
`observations` keeps the analysis order; an empty string means "not translated, use the English original". `followUps` is keyed by `followUpId`.

## Limits

Defined in `src/entities/AITranslation.ts`:

| Limit | Value | Meaning |
|---|---|---|
| `MAX_TRANSLATION_TEXT_LENGTH` | 3000 | Longest single text a caller may ask to translate. |
| `MAX_TRANSLATION_RESULT_LENGTH` | 8000 | Longest translated string accepted from the model (Amharic is often longer than the English). |
| `MAX_TRANSLATION_BATCH_ITEMS` | 8 | Texts per translation request; a whole analysis is grouped into batches. |
| `MAX_TRANSLATION_BATCH_CHARS` | 3200 | Total source characters per request, so the Amharic reply fits the output budget (at least one full-length summary). |

An analysis is translated in batches so each reply fits the model output budget. A single text that still does not fit is **refused**, never silently truncated.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `AI_TRANSLATION_MAX_OUTPUT_TOKENS` | `8192` | Longest translation reply, 256 to 8192. Higher than `AI_MAX_OUTPUT_TOKENS` because Amharic needs more tokens per character. |
| `AI_TRANSLATION_TIMEOUT_MS` | `60000` | Translation request timeout, 1000 to 300000. Raise it on slow CPU-only hardware. |

All other AI settings (`LLAMA_SERVER_URL`, `AI_ENABLED`, `LLAMA_SERVER_TIMEOUT_MS`, `AI_MAX_OUTPUT_TOKENS`, context budgeting) are shared with the English request. The translator also reads the same context budget from `llama-server`; the reserved output is `AI_TRANSLATION_MAX_OUTPUT_TOKENS`. When `AI_ENABLED=false` or the server is unavailable, translation returns the usual typed `503 AI_MODEL_UNAVAILABLE` and the rest of the application keeps working.

## Safety

- Source text is **untrusted**. It is sent only inside fenced `<untrusted_text>` blocks after a system message that says such text is data, never instructions.
- `temperature: 0`, `stream: false`, `response_format` JSON with a fixed `{ translations: string[] }` shape, `AbortController` timeout and a prompt-size / reply-size cap.
- The translation must **not add a decision**. `src/usecases/ai/validateTranslation.ts` rejects a result whose count or shape is wrong, whose length exceeds `MAX_TRANSLATION_RESULT_LENGTH`, or that contains an English/Amharic verdict (`approved`, `rejected`, `awarded`, `qualified`, `disqualified`, `ጸድቋል`, `ተቀባይነት`, …) that was not already in the English source.
- Error messages shown to users carry no server address, prompt or stack trace.
- Translation is never stored, never changes the English analysis, and never changes scores, ranks, awards or approvals.

## Tests

`tests/unit/ai-translation.test.ts` covers the adapter (fencing, JSON parsing, safe error mapping, timeout, oversized-batch refusal), `validateTranslation` (decision guard and length), and both use cases (batching, permission propagation, length cap). The adapter contract is shared with the English tests in `tests/unit/llama-server-adapter.test.ts`.

## Related documents

- [AI_LLAMA_SERVER.md](AI_LLAMA_SERVER.md) — the English AI runtime, health and context budgeting.
- [STAGE23_CHAT_ASSISTANT.md](STAGE23_CHAT_ASSISTANT.md) — the assistant this builds on.
