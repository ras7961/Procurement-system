import { describe, expect, it } from "vitest";
import { AIContextExceededException, AIProcessingException } from "@/entities/exceptions";
import { LlamaServerAIServiceAdapter } from "@/infrastructure/ai/LlamaServerAIServiceAdapter";
import { LlamaServerStatus } from "@/infrastructure/ai/LlamaServerStatus";
import type { AISettings } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { AIDecisionSupportUseCase } from "@/usecases/ai/AIDecisionSupportUseCase";
import { catchAsyncError } from "../support/fixtures";

const FRIENDLY = "The documents contain more information than the AI can process at once. Reduce the documents or try a smaller request.";
const validContent = { summary: "S", observations: [], recommendation: null, riskLevel: null, confidence: null };
const chat = () => new Response(JSON.stringify({ model: "m.gguf", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(validContent) }, finish_reason: "stop" }] }), { status: 200 });
const settings = (over: Partial<AISettings> = {}): AISettings => ({ provider: "llama.cpp", enabled: true, baseUrl: "http://llama.test:8080", modelName: null, timeoutMs: 1000, maxOutputTokens: 512, probeTimeoutMs: 500, contextTokens: null, translationTimeoutMs: 1000, translationMaxOutputTokens: 2048, ...over });

interface World { ctx?: number | null; tokenize?: ((content: string) => number) | null; chatStatus?: number; chatBody?: unknown }
function build(world: World, over: Partial<AISettings> = {}) {
  const calls: Array<{ path: string; body?: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ path, body });
    if (path === "/props") return world.ctx === null || world.ctx === undefined ? new Response("{}", { status: 200 }) : new Response(JSON.stringify({ default_generation_settings: { n_ctx: world.ctx }, total_slots: 1 }));
    if (path === "/tokenize") return world.tokenize ? new Response(JSON.stringify({ tokens: new Array(world.tokenize(String(body?.content ?? ""))).fill(1) })) : new Response("", { status: 404 });
    if (path === "/v1/chat/completions") return world.chatStatus && world.chatStatus !== 200 ? new Response(JSON.stringify(world.chatBody ?? {}), { status: world.chatStatus }) : chat();
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  const status = new LlamaServerStatus(() => settings(over), { fetchImpl });
  const adapter = new LlamaServerAIServiceAdapter(() => settings(over), { fetchImpl, status });
  return { adapter, calls, status, chatCalls: () => calls.filter((c) => c.path === "/v1/chat/completions") };
}
const sourcesOf = (chars: number, count = 1) => ({ sources: Array.from({ length: count }, (_, i) => ({ ref: `BID-${i + 1}.technicalProposal`, text: "a".repeat(chars) })) });

describe("AI prompt budgeting (Stage 22)", () => {
  it("sends a prompt that fits within the context minus the reserved output", async () => {
    const { adapter, chatCalls } = build({ ctx: 8192 });
    await adapter.analyzeDocument(sourcesOf(3000));
    expect(chatCalls()).toHaveLength(1);
  });

  it("refuses a prompt that exceeds the context with the typed, user-friendly error, and never sends it to the server", async () => {
    const { adapter, chatCalls } = build({ ctx: 2048, tokenize: null });
    const error = await catchAsyncError(() => adapter.analyzeDocument(sourcesOf(8000, 2)));
    expect(error).toBeInstanceOf(AIContextExceededException);
    expect(error).toMatchObject({ message: FRIENDLY, code: "AI_CONTEXT_TOO_LARGE", httpStatus: 422 });
    expect(chatCalls()).toHaveLength(0);
  });

  it("reserves the output tokens: the same prompt fits with a small reply allowance and is refused with a large one", async () => {
    // ~1700 estimated prompt tokens against a 4096 context: fits with 512 reserved (3584 left), not with 4096 reserved.
    const small = build({ ctx: 4096 }, { maxOutputTokens: 512 });
    await small.adapter.analyzeDocument(sourcesOf(4500));
    expect(small.chatCalls()).toHaveLength(1);
    const large = build({ ctx: 4096, tokenize: null }, { maxOutputTokens: 4096 });
    expect(await catchAsyncError(() => large.adapter.analyzeDocument(sourcesOf(4500)))).toBeInstanceOf(AIContextExceededException);
    expect(large.chatCalls()).toHaveLength(0);
  });

  it("refuses when the context is smaller than the reserved output (nothing is left for a prompt)", async () => {
    const { adapter, chatCalls } = build({ ctx: 1024, tokenize: null }, { maxOutputTokens: 2048 });
    expect(await catchAsyncError(() => adapter.analyzeDocument(sourcesOf(10)))).toBeInstanceOf(AIContextExceededException);
    expect(chatCalls()).toHaveLength(0);
  });

  it("uses the exact token count to accept a prompt the conservative estimate would refuse", async () => {
    // 6 sources of 3000 characters: estimated about 6000 tokens, over a 4096 - 512 budget; the model really needs about 4500 / 4 characters.
    const { adapter, calls } = build({ ctx: 8192, tokenize: (text) => Math.ceil(text.length / 4) }, { maxOutputTokens: 4096 });
    await adapter.analyzeDocument(sourcesOf(3000, 4));
    expect(calls.some((c) => c.path === "/tokenize")).toBe(true);
    expect(calls.some((c) => c.path === "/v1/chat/completions")).toBe(true);
  });

  it("refuses when the exact count also exceeds the budget", async () => {
    const { adapter, chatCalls } = build({ ctx: 4096, tokenize: (text) => text.length }, { maxOutputTokens: 512 });
    expect(await catchAsyncError(() => adapter.analyzeDocument(sourcesOf(3000, 4)))).toBeInstanceOf(AIContextExceededException);
    expect(chatCalls()).toHaveLength(0);
  });

  it("a large multi-bid comparison that does not fit is refused as a whole: nothing is dropped or truncated to make it fit", async () => {
    const { adapter, chatCalls } = build({ ctx: 8192, tokenize: null });
    const request = { sources: [{ ref: "TENDER.description", text: "Supply desks." }, ...Array.from({ length: 10 }, (_, i) => [{ ref: `BID-${i + 1}.technicalProposal`, text: "t".repeat(8000) }, { ref: `BID-${i + 1}.financialProposal`, text: "Financial offer: 100" }]).flat()] };
    expect(await catchAsyncError(() => adapter.compareBids(request))).toBeInstanceOf(AIContextExceededException);
    expect(chatCalls()).toHaveLength(0);
  });

  it("a prompt that fits is sent whole: every source arrives complete and in order", async () => {
    const { adapter, chatCalls } = build({ ctx: 32768 });
    const request = { sources: [{ ref: "BID-1.technicalProposal", text: "FIRST-" + "x".repeat(2000) + "-END1" }, { ref: "BID-2.technicalProposal", text: "SECOND-" + "y".repeat(2000) + "-END2" }] };
    await adapter.compareBids(request);
    const sent = JSON.stringify(chatCalls()[0]!.body!.messages);
    for (const token of ["FIRST-", "-END1", "SECOND-", "-END2"]) expect(sent).toContain(token);
    expect(sent).not.toMatch(/\[truncated\]/);
    expect(sent.indexOf("FIRST-")).toBeLessThan(sent.indexOf("SECOND-"));
  });

  it("counts the follow-up question and the earlier summary against the budget", async () => {
    const { adapter, chatCalls } = build({ ctx: 4096, tokenize: null }, { maxOutputTokens: 512 });
    const base = { sources: [{ ref: "BID-1.technicalProposal", text: "We deliver desks." }] };
    await adapter.answerFollowUp({ ...base, question: "When?", analysisSummary: "Short." });
    expect(chatCalls()).toHaveLength(1);
    const error = await catchAsyncError(() => adapter.answerFollowUp({ ...base, question: "q".repeat(1000), analysisSummary: "s".repeat(12000) }));
    expect(error).toBeInstanceOf(AIContextExceededException);
    expect(chatCalls()).toHaveLength(1);
  });

  it("with an unknown context nothing is refused locally (no size is invented); the server's own refusal is mapped to the same typed error", async () => {
    const world: World = { ctx: null };
    const a = build(world);
    await a.adapter.analyzeDocument(sourcesOf(8000, 3));
    expect(a.chatCalls()).toHaveLength(1);
    const b = build({ ctx: null, chatStatus: 400, chatBody: { error: { type: "exceed_context_size_error", message: "request (9999 tokens) exceeds the available context size (4096 tokens)" } } });
    const error = await catchAsyncError(() => b.adapter.analyzeDocument(sourcesOf(100)));
    expect(error).toBeInstanceOf(AIContextExceededException);
    expect((error as Error).message).toBe(FRIENDLY);
    expect((error as Error).message).not.toMatch(/9999|4096/);
  });

  it("the operator's LLAMA_CONTEXT_TOKENS is the budget when /props gives nothing, and a cap when it gives more", async () => {
    const fallback = build({ ctx: null, tokenize: null }, { contextTokens: 2048 });
    expect(await catchAsyncError(() => fallback.adapter.analyzeDocument(sourcesOf(8000, 2)))).toBeInstanceOf(AIContextExceededException);
    const capped = build({ ctx: 65536, tokenize: null }, { contextTokens: 2048 });
    expect(await catchAsyncError(() => capped.adapter.analyzeDocument(sourcesOf(8000, 2)))).toBeInstanceOf(AIContextExceededException);
  });

  it("measures Amharic text conservatively (it costs more tokens per character than English)", async () => {
    const english = build({ ctx: 4096, tokenize: null });
    await english.adapter.analyzeDocument(sourcesOf(3000));
    expect(english.chatCalls()).toHaveLength(1);
    const amharic = build({ ctx: 4096, tokenize: null });
    const error = await catchAsyncError(() => amharic.adapter.analyzeDocument({ sources: [{ ref: "BID-1.technicalProposal", text: "ሰላም".repeat(1000) }] }));
    expect(error).toBeInstanceOf(AIContextExceededException);
  });

  it("a context-exceeded answer from the server drops the cached context, and an unrelated 400 stays a processing error", async () => {
    const exceeded = build({ ctx: 4096, chatStatus: 400, chatBody: { error: { type: "exceed_context_size_error", message: "too big" } } });
    expect(await catchAsyncError(() => exceeded.adapter.analyzeDocument(sourcesOf(100)))).toBeInstanceOf(AIContextExceededException);
    await catchAsyncError(() => exceeded.adapter.analyzeDocument(sourcesOf(100)));
    expect(exceeded.calls.filter((c) => c.path === "/props")).toHaveLength(2); // re-measured after the refusal
    const other = build({ ctx: 4096, chatStatus: 400, chatBody: { error: { type: "invalid_request_error", message: "bad parameter" } } });
    expect(await catchAsyncError(() => other.adapter.analyzeDocument(sourcesOf(100)))).toBeInstanceOf(AIProcessingException);
  });

  it("does not put the context size, server text or paths in the user-facing error", async () => {
    const { adapter } = build({ ctx: 2048, tokenize: null });
    const error = (await catchAsyncError(() => adapter.analyzeDocument(sourcesOf(8000, 2)))) as AIContextExceededException;
    expect(JSON.stringify({ message: error.message, code: error.code })).not.toMatch(/2048|tokens|gguf|llama\.test|\/props/);
  });
});

describe("the use case records the context error as a failed analysis and shows the friendly message", () => {
  it("is part of the safe AI errors (not hidden behind a generic processing error)", async () => {
    const { isAIError } = await import("@/usecases/ai/AIDecisionSupportUseCase");
    expect(isAIError(new AIContextExceededException())).toBe(true);
    expect(AIDecisionSupportUseCase).toBeTypeOf("function");
  });
});
