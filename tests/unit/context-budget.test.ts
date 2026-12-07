import { describe, expect, it } from "vitest";
import { effectiveContext, estimatePromptTokens, estimateTokens, MESSAGE_OVERHEAD_TOKENS, promptTokenBudget, SAFETY_MARGIN_TOKENS } from "@/infrastructure/ai/contextBudget";

describe("context budget helpers (Stage 22)", () => {
  it("estimates ASCII text at no fewer than a quarter token per character, and Ge'ez text much higher", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("a".repeat(300))).toBe(100);
    expect(estimateTokens("ሰላም".repeat(100))).toBeGreaterThan(estimateTokens("a".repeat(300)));
    expect(estimateTokens("ሰላም")).toBe(5); // 3 characters * 1.5, rounded up
  });
  it("adds per-message and fixed overhead for a whole prompt", () => {
    expect(estimatePromptTokens([{ content: "a".repeat(30) }, { content: "" }])).toBe(10 + 2 * MESSAGE_OVERHEAD_TOKENS + SAFETY_MARGIN_TOKENS);
  });
  it("reserves the output tokens inside the context and never goes negative", () => {
    expect(promptTokenBudget(8192, 2048)).toBe(6144);
    expect(promptTokenBudget(2048, 2048)).toBe(0);
    expect(promptTokenBudget(1024, 2048)).toBe(0);
  });
  it("combines the discovered context with the operator cap: the smaller wins, and unknown stays unknown", () => {
    expect(effectiveContext(8192, 4096)).toBe(4096);
    expect(effectiveContext(2048, 4096)).toBe(2048);
    expect(effectiveContext(null, 4096)).toBe(4096);
    expect(effectiveContext(8192, null)).toBe(8192);
    expect(effectiveContext(null, null)).toBeNull();
  });
});
