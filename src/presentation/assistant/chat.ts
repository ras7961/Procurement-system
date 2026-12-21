/**
 * Stage 23: pure chat logic for the assistant screen (no React, no I/O), so it can be tested without a browser.
 * The conversation lives in this browser (localStorage) until New or Sign out. The server is stateless: with each question the browser sends the last few finished messages.
 */
export const MIN_QUESTION = 3;
export const MAX_QUESTION = 500;
/** Must not exceed the server limits (MAX_HISTORY_MESSAGES / MAX_HISTORY_MESSAGE_LENGTH in AssistantUseCase). */
export const HISTORY_LIMIT = 6;
export const HISTORY_TEXT_LIMIT = 3000;

export interface AssistantNextStep { label: string; where: string; href: string; priority: "now" | "today" | "soon"; dueHint: string | null }

export interface AssistantAnswer {
  answer: string;
  nextSteps: AssistantNextStep[];
  blockers: string[];
  sourcesUsed: string[];
  observations: Array<{ statement: string; sources: Array<{ ref: string; quote: string | null }> }>;
  modelName: string;
  notice: string;
  /** Stage 27: id of the saved turn; present when the server stored it, so the screen can send feedback. */
  interactionId?: string;
}

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** The structured answer behind an assistant message (supporting points, sources). */
  answer?: AssistantAnswer;
  /** An assistant message that is an error notice (not an answer): shown with a retry, never sent back as history. */
  failed?: boolean;
  /** The question that was being answered, so a failed message can be retried. */
  retryOf?: string;
}

/** The finished messages that came BEFORE the new question, newest last, as the server expects them. Errors are never sent. */
export function historyFor(messages: readonly ChatMessage[]): Array<{ role: "user" | "assistant"; text: string }> {
  return messages
    .filter((m) => m.failed !== true && m.text.trim().length > 0)
    .slice(-HISTORY_LIMIT)
    .map((m) => ({ role: m.role, text: m.text.trim().slice(0, HISTORY_TEXT_LIMIT) }));
}

/** How many earlier messages the assistant no longer reads because only the last HISTORY_LIMIT are sent (failed replies are not counted). */
export function olderMessagesIgnored(messages: readonly ChatMessage[]): number {
  return Math.max(0, messages.filter((m) => m.failed !== true && m.text.trim().length > 0).length - HISTORY_LIMIT);
}

/** Returns an error message for a question that cannot be sent, or null. */
export function questionProblem(text: string): string | null {
  const q = text.trim();
  return q.length < MIN_QUESTION || q.length > MAX_QUESTION ? `Ask a question of ${MIN_QUESTION} to ${MAX_QUESTION} characters.` : null;
}

/** Enter sends, Shift+Enter makes a new line, and Enter while an input method is composing text (for example Amharic) never sends. */
export function isSendKey(event: { key: string; shiftKey: boolean; isComposing?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing && !event.altKey;
}
