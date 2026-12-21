# Stage 23 — AI Assistant as a Chat

Branch `stage-23-chat-assistant`, created from `stage-22-ai-context-and-health` (`a802fa8`). Nothing was pushed; `main` was not touched. The commit hash is given in the hand-over message.

**Read this first.** The assistant was tested in a real browser (Playwright, Chromium) against the running demo app and a real llama.cpp `llama-server` loaded with the **tiny stand-in model** (it always answers "Scripted OK."). That proves the chat screen, the request flow and the history handling. It does **not** show how well a real model follows a conversation.

## 1. What changed

The assistant page was a single question box that showed one answer at a time. It is now a chat: you ask, it answers, you reply, and the earlier messages are taken into account.

| Area | Change |
|---|---|
| Screen | `AssistantPage.tsx` rewritten as a conversation: your messages on the right, the assistant's on the left, a typing indicator while it works, role-specific starter questions on an empty chat, **New chat**, an expandable "Supporting points and sources" under each answer, a **Try again** button after a failed answer. |
| Keyboard | **Enter** sends, **Shift+Enter** adds a line, Enter while an input method is composing text (for example Amharic) does not send. The box grows with the text up to 5 lines. |
| Logic | `src/presentation/assistant/chat.ts`: pure functions (history selection, question check, send-key rule) so they can be unit-tested without a browser. |
| Server | `AssistantUseCase.ask` and `AssistantController` accept an optional `history` (at most 6 `{role, text}` messages, each at most 3000 characters). It is validated strictly, cleaned like any user text, and passed to the AI as fenced, untrusted "earlier messages" context through the existing `analysisSummary` slot. Earlier assistant replies are shortened to 1200 characters. |
| Styles | A "Stage 23" section appended to `globals.css` (chat classes, responsive, reduced-motion) and a `.sr-only` class. |

## 2. Design decisions (please confirm)

1. **The conversation is not stored on the server by this stage.** It lives in the browser page only and disappears when you leave the page or press New chat. The server stays stateless: no new collection, no new repository, no confidential answers kept. This matches the existing rule that assistant answers are never stored. If you want saved conversations (history list, audit), that is a separate stage with a repository and retention rules. **Superseded in Stage 27:** turns are now saved for their owner for 90 days (clearable, rateable, TTL-removed); the browser still sends only the last 6 messages and saved turns are never evidence and never retrain the model. See `docs/STAGE27_AI_ASSISTANT_GROUNDING.md`. **Later update:** the in-progress conversation is now kept in the browser's `localStorage`, per user and per view (the floating sidebar and `/assistant` page are separate transcripts), and is cleared by New / New chat or Sign out.
2. **History is context, not evidence.** The earlier messages help the model understand "the second one" or "that tender". They are labelled as not records, may contain wrong earlier replies, and are never a source the model can cite. Every answer is still built from the records the signed-in user is allowed to see, read fresh with each message.
3. **Only 6 earlier messages are sent.** This keeps prompts small for a small CPU model, and the Stage 22 context budget still counts them: a conversation that no longer fits is refused with the friendly error, not truncated silently. Start a New chat if that happens.

## 3. Safety, unchanged

Role-based scope, the sealed-bid rule, supplier budget hiding, the "no winner, no award, no ranking" reply filter, citation validation and the AI timeouts are exactly as before. Pasted instructions in earlier messages are treated as data (fenced by the adapter, never placed in the question). No new role or permission was added; the endpoint still needs the existing `tender:read` permission and a trusted origin.

## 4. Tests performed and exact results

| Check | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npm run lint` (full) | exit 0 |
| `npx vitest run` with real MongoDB (standalone and replica set) | **137 files passed, 1 skipped; 2 697 tests passed, 21 skipped, 0 failed** (9 new) |
| Architecture checks (part of the vitest run) | passed |
| `npm run build` (production) | exit 0 |
| Browser check `tests/e2e/stage23-chat.cjs` (manual script, Chromium, running demo app, real `llama-server`, stand-in model) | **16 / 16 passed** |

New automated tests (`tests/unit/assistant-chat.test.ts`, 9): browser and server limits agree; history keeps the last 6 finished messages in order, never errors, caps length; question length rule; Enter / Shift+Enter / composing; first question has no history; later questions carry it as untrusted, non-evidence context; long earlier replies are shortened; eight kinds of malformed history are rejected before any record is read or the AI is called; a conversation cannot make the assistant name a winner; pasted instructions stay in the data block.

Browser script covers: role-specific starters, New chat disabled when empty, click on a starter, answer bubble, follow-up with Enter sends the previous question and answer as history, Shift+Enter adds a line without sending, a too-short question gives an inline message and sends nothing, a dropped network request gives an error bubble with Try again, the retry asks the same question once and the error is not sent as history, history capped at 6, New chat clears everything and the next question has no history, nothing from the conversation is kept in localStorage or sessionStorage, and a 375 px phone width has no sideways scrolling.

## 5. Remaining limitations

1. **No real model.** Quality of multi-turn answers with a real small model is untested. Small models may lose the thread; New chat is the remedy.
2. **No streaming.** Each answer appears whole. On a CPU-only machine with a small model a reply can take a long time; the typing indicator is the only progress signal. Streaming would need changes to the AI interface and is out of scope.
3. **Not saved.** A page reload or navigation ends the conversation (intended, see section 2).
4. The "does not name a winner" filter is the existing pattern-based check; it catches phrases such as "should win" or "is the winner" but is a heuristic, not a guarantee. People still make every decision.
5. Amharic input: the composing-text rule is unit-tested, but it was not tried with a real Amharic keyboard.
6. For a moment after the page opens, the starter questions are empty until the session loads (cosmetic).
7. Keyboard and screen-reader use were considered (labelled input, log region, status text, focus returns to the box) but only checked through the browser script, not with a screen reader.
8. Only broker1 was driven in the browser; the other roles use the same page and the same server rules, covered by the earlier Stage 18/21 tests.

## 6. Files changed

New: `src/presentation/assistant/chat.ts`, `tests/unit/assistant-chat.test.ts`, `tests/e2e/stage23-chat.cjs`, `docs/STAGE23_CHAT_ASSISTANT.md`.
Modified: `src/presentation/assistant/AssistantPage.tsx`, `src/usecases/assistant/AssistantUseCase.ts`, `src/controllers/AssistantController.ts`, `src/app/globals.css`.
