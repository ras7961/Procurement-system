import { AIContextExceededException } from "@/entities/exceptions";
import { LlamaServerStatus } from "@/infrastructure/ai/LlamaServerStatus";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AIModelUnavailableException, AIProcessingException, AIResponseValidationException, AnalysisTimeoutException } from "@/entities/exceptions";
import { LlamaServerAIServiceAdapter } from "@/infrastructure/ai/LlamaServerAIServiceAdapter";
import type { AISettings } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { validateAIOutput } from "@/usecases/ai/validateAIOutput";
import { startFakeLlamaServer, type FakeLlamaServer } from "../support/fakeLlamaServer";

/**
 * The llama-server ADAPTER over REAL HTTP (real fetch, a real socket, real timeouts) against a local STAND-IN server, not against llama-server itself.
 * It proves the wire handling: URL, JSON body, parsing, status mapping, abort on timeout. It does NOT prove that a real model follows the prompt.
 */
let fake: FakeLlamaServer;
beforeAll(async () => { fake = await startFakeLlamaServer(); });
afterAll(async () => { await fake.stop(); });

const settings = (over: Partial<AISettings> = {}): AISettings => ({ provider: "llama.cpp", enabled: true, baseUrl: fake.url, modelName: "stand-in", timeoutMs: 2000, maxOutputTokens: 256, probeTimeoutMs: 1000, contextTokens: null, translationTimeoutMs: 2000, translationMaxOutputTokens: 2048, ...over });
const sources = [{ ref: "BID-1.technicalProposal", text: "We deliver desks and chairs within thirty days." }];

describe("LlamaServerAIServiceAdapter over real HTTP (stand-in server)", () => {
  it("analyses, and the output passes the same validation the use case applies", async () => {
    fake.mode = {};
    const out = await new LlamaServerAIServiceAdapter(() => settings()).analyzeDocument({ sources });
    expect(fake.requests.at(-1)).toMatchObject({ path: "/v1/chat/completions", body: { model: "stand-in", stream: false, temperature: 0, max_tokens: 256 } });
    const validated = validateAIOutput(out, sources);
    expect(validated.observations).toHaveLength(1);
    expect(validated.discardedFindings).toBe(0);
  });

  it("answers a follow-up question and sends the question fenced", async () => {
    fake.mode = {};
    const out = await new LlamaServerAIServiceAdapter(() => settings()).answerFollowUp({ sources, question: "Is installation included?", analysisSummary: "Earlier summary." });
    expect(out.summary).toBe("Stand-in answer to: Is installation included?");
    expect(JSON.stringify(fake.requests.at(-1)!.body)).toContain("<reviewer_question>");
    expect(validateAIOutput(out, sources).observations).toHaveLength(1);
  });

  it("times out (AbortController) when the server is too slow", async () => {
    fake.mode = { delayMs: 600 };
    await expect(new LlamaServerAIServiceAdapter(() => settings({ timeoutMs: 100 })).compareBids({ sources })).rejects.toBeInstanceOf(AnalysisTimeoutException);
    fake.mode = {};
  });

  it.each([[404, AIModelUnavailableException], [503, AIModelUnavailableException], [500, AIProcessingException]])("maps HTTP %i to a safe error", async (status, type) => {
    fake.mode = { status };
    await expect(new LlamaServerAIServiceAdapter(() => settings()).assessRisk({ sources })).rejects.toBeInstanceOf(type);
    fake.mode = {};
  });

  it("rejects a malformed reply as invalid, and reports an unreachable server as unavailable", async () => {
    fake.mode = { raw: "not json" };
    await expect(new LlamaServerAIServiceAdapter(() => settings()).checkCompliance({ sources })).rejects.toBeInstanceOf(AIResponseValidationException);
    fake.mode = {};
    await expect(new LlamaServerAIServiceAdapter(() => settings({ baseUrl: "http://127.0.0.1:1" })).checkCompliance({ sources })).rejects.toBeInstanceOf(AIModelUnavailableException);
  });
});

describe("Stage 22 over real HTTP (stand-in server): context discovery, budgeting and health", () => {
  const fresh = (over: Partial<AISettings> = {}) => {
    const status = new LlamaServerStatus(() => settings(over));
    return { status, adapter: new LlamaServerAIServiceAdapter(() => settings(over), { status }) };
  };
  const reset = () => { fake.requests.length = 0; fake.mode = {}; };

  it("discovers the per-request context from /props and /slots and budgets against it", async () => {
    reset();
    fake.mode = { ctx: 1024, slots: 2 };
    const { status, adapter } = fresh({ maxOutputTokens: 256 });
    expect(await status.discoverContext()).toEqual({ requestTokens: 1024, slots: 2 });
    const error = await adapter.analyzeDocument({ sources: [{ ref: "BID-1.technicalProposal", text: "x".repeat(8000) }] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AIContextExceededException);
    expect(fake.requests.some((r) => r.path === "/v1/chat/completions")).toBe(false);
    expect(fake.requests.filter((r) => r.path === "/props")).toHaveLength(1);
  });

  it("a prompt that fits is sent, and /props is not asked again for the next request", async () => {
    reset();
    fake.mode = { ctx: 8192 };
    const { adapter } = fresh();
    await adapter.analyzeDocument({ sources }); await adapter.analyzeDocument({ sources });
    expect(fake.requests.filter((r) => r.path === "/v1/chat/completions")).toHaveLength(2);
    expect(fake.requests.filter((r) => r.path === "/props")).toHaveLength(1);
  });

  it("a missing or malformed /props leaves the context unknown, so the request is sent unbudgeted", async () => {
    for (const ctx of [null, "malformed"] as const) {
      reset();
      fake.mode = { ctx };
      const { status, adapter } = fresh();
      expect(await status.getRequestContextTokens()).toBeNull();
      await adapter.analyzeDocument({ sources });
      expect(fake.requests.some((r) => r.path === "/v1/chat/completions")).toBe(true);
    }
  });

  it("maps the server's own context-exceeded answer (HTTP 400) to the typed error", async () => {
    reset();
    fake.mode = { ctx: null, exceedContext: true };
    const error = await fresh().adapter.analyzeDocument({ sources }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AIContextExceededException);
    expect(JSON.stringify(error)).not.toContain("9999");
  });

  it("uses /tokenize to settle a borderline budget", async () => {
    reset();
    fake.mode = { ctx: 4096 };
    const { adapter } = fresh({ maxOutputTokens: 256 });
    // about 3 900 characters: the conservative estimate (1/3 token per character) is over budget, the stand-in's exact count (1/4) is not.
    await adapter.analyzeDocument({ sources: [{ ref: "BID-1.technicalProposal", text: "a".repeat(10_200) }] });
    expect(fake.requests.some((r) => r.path === "/tokenize")).toBe(true);
    expect(fake.requests.some((r) => r.path === "/v1/chat/completions")).toBe(true);
  });

  it("health: available when /health answers 200, unavailable while loading (503), and not_configured without a URL", async () => {
    reset();
    expect((await fresh().status.check()).status).toBe("available");
    fake.mode = { healthStatus: 503 };
    expect((await fresh().status.check()).status).toBe("unavailable");
    expect(await fresh({ baseUrl: null }).status.check()).toEqual({ status: "not_configured" });
  });

  it("health: a server that is too slow is reported unavailable after the short probe timeout, not the analysis timeout", async () => {
    reset();
    fake.mode = { delayMs: 3000 };
    const started = Date.now();
    const out = await fresh({ probeTimeoutMs: 300, timeoutMs: 60_000 }).status.check();
    expect(out).toEqual({ status: "unavailable" });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("health: a stopped server is unavailable (connection refused)", async () => {
    reset();
    expect(await fresh({ baseUrl: "http://127.0.0.1:1" }).status.check()).toEqual({ status: "unavailable" });
  });

  it("never returns the model path the server reports in /props", async () => {
    reset();
    const { status } = fresh();
    expect(JSON.stringify(await status.discoverContext())).not.toContain("secret");
    expect(JSON.stringify(await status.check())).not.toContain("secret");
  });
});
