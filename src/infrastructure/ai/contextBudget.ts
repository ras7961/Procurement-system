/**
 * Stage 22: pure helpers for budgeting a prompt against the context ONE llama-server request can use. No I/O, no provider knowledge beyond numbers.
 *
 * Tokens are estimated WITHOUT a tokenizer dependency, deliberately on the high side (over-estimating can only cause an extra exact
 * count through the server's /tokenize endpoint; under-estimating would let an oversized request reach the server). The server's own
 * "context exceeded" answer remains the last safety net and is mapped to the same typed error.
 */

/** Typical English text is about 4 characters per token; digits, symbols, JSON and tables cost more, so 3 is used. */
export const ASCII_CHARS_PER_TOKEN = 3;
/** Non-ASCII scripts (for example Amharic/Ge'ez) can cost one or more tokens per character; 1.5 is used. */
export const NON_ASCII_TOKENS_PER_CHAR = 1.5;
/** Chat-template markers and role headers around the messages. */
export const MESSAGE_OVERHEAD_TOKENS = 32;
/** A fixed allowance on top, for the template's own start/end tokens and estimation error. */
export const SAFETY_MARGIN_TOKENS = 128;

export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const character of text) {
    if (character.charCodeAt(0) < 128) ascii += 1;
    else other += 1;
  }
  return Math.ceil(ascii / ASCII_CHARS_PER_TOKEN + other * NON_ASCII_TOKENS_PER_CHAR);
}

/** Estimated tokens of a whole chat request (every message, plus per-message and fixed overhead). */
export function estimatePromptTokens(messages: ReadonlyArray<{ content: string }>): number {
  return messages.reduce((total, m) => total + estimateTokens(m.content) + MESSAGE_OVERHEAD_TOKENS, 0) + SAFETY_MARGIN_TOKENS;
}

/**
 * Tokens available for the prompt: the per-request context minus the tokens reserved for the reply (max_tokens). The reply is generated
 * inside the same context window, so it must be reserved or a long answer would be cut off or rejected.
 * Returns 0 when nothing is left for a prompt (a context smaller than the reserved output).
 */
export function promptTokenBudget(contextTokens: number, reservedOutputTokens: number): number {
  return Math.max(0, Math.floor(contextTokens) - Math.floor(reservedOutputTokens));
}

/** Combines what the server reports with the operator's optional cap. null means "unknown": no local budget can be made. */
export function effectiveContext(discovered: number | null, configuredCap: number | null): number | null {
  if (discovered !== null && configuredCap !== null) return Math.min(discovered, configuredCap);
  return discovered ?? configuredCap;
}
