import { describe, expect, it, vi } from "vitest";
import { AIModelUnavailableException, AIProcessingException, AnalysisTimeoutException } from "@/entities/exceptions";
import { OpenAICompatibleCloudAIServiceAdapter } from "@/infrastructure/ai/OpenAICompatibleCloudAIServiceAdapter";
import { FailoverAIServiceAdapter, type AIProvider } from "@/infrastructure/ai/FailoverAIServiceAdapter";
import type { CloudAISettings } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { catchAsyncError } from "../support/fixtures";

const settings: CloudAISettings = {
  provider: "openai-compatible",
  enabled: true,
  baseUrl: "https://cloud.test/v1",
  apiKey: "secret-key",
  modelName: "gemini-test",
  timeoutMs: 1000,
  maxOutputTokens: 512,
  translationTimeoutMs: 1000,
  translationMaxOutputTokens: 2048,
};
const request = { sources: [{ ref: "BID-1.technicalProposal", text: "We deliver desks." }] };
const validContent = { summary: "S", observations: [{ category: "C", statement: "T", severity: "Info", sources: [{ ref: "BID-1.technicalProposal", quote: null }] }], recommendation: null, riskLevel: "Low", confidence: 0.5 };
const reply = (content: unknown, status = 200) => new Response(JSON.stringify({ model: "gemini-test", choices: [{ index: 0, message: { role: "assistant", content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }] }), { status });

describe("OpenAICompatibleCloudAIServiceAdapter", () => {
  it("sends a JSON-mode request to the configured OpenAI-compatible endpoint with a Bearer key and parses the reply", async () => {
    let seen: { url: string; headers: Headers; body: Record<string, unknown> } | null = null;
    const adapter = new OpenAICompatibleCloudAIServiceAdapter(settings, {
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) };
        return reply(validContent);
      }) as unknown as typeof fetch,
    });

    const out = await adapter.compareBids(request);
    expect(out).toMatchObject({ summary: "S", modelName: "gemini-test", riskLevel: "Low", confidence: 0.5 });
    expect(seen!.url).toBe("https://cloud.test/v1/chat/completions");
    expect(seen!.headers.get("authorization")).toBe("Bearer secret-key");
    expect(seen!.body).toMatchObject({ model: "gemini-test", stream: false, temperature: 0, max_tokens: 512, response_format: { type: "json_object" } });
    const [system, user] = seen!.body.messages as Array<{ role: string; content: string }>;
    expect(system!.content).toMatch(/never award/i);
    expect(system!.content).toContain("JSON Schema");
    expect(user!.content).toContain('<untrusted_source ref="BID-1.technicalProposal">');
    expect(JSON.stringify(out)).not.toContain("secret-key");
  });

  it("maps key/quota/outage and bad-request statuses to the safe AI exceptions", async () => {
    const run = (status: number) => catchAsyncError(() => new OpenAICompatibleCloudAIServiceAdapter(settings, { fetchImpl: (async () => new Response("{}", { status })) as unknown as typeof fetch }).analyzeDocument(request));
    expect(await run(401)).toBeInstanceOf(AIModelUnavailableException);
    expect(await run(403)).toBeInstanceOf(AIModelUnavailableException);
    expect(await run(429)).toBeInstanceOf(AIModelUnavailableException);
    expect(await run(503)).toBeInstanceOf(AIModelUnavailableException);
    expect(await run(400)).toBeInstanceOf(AIProcessingException);
  });

  it("maps an aborted request to a timeout exception", async () => {
    const slow = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => { const error = new Error("aborted"); error.name = "AbortError"; reject(error); });
    })) as unknown as typeof fetch;
    const error = await catchAsyncError(() => new OpenAICompatibleCloudAIServiceAdapter({ ...settings, timeoutMs: 10 }, { fetchImpl: slow }).analyzeDocument(request));
    expect(error).toBeInstanceOf(AnalysisTimeoutException);
  });
});

describe("FailoverAIServiceAdapter", () => {
  const provider = (name: string, analyzeDocument: () => Promise<unknown>): AIProvider => ({ name, ai: { analyzeDocument } as unknown as AIProvider["ai"] });

  it("returns the local answer when the cloud provider fails, and reports the fallback", async () => {
    const onFallback = vi.fn();
    const chain = new FailoverAIServiceAdapter([
      provider("cloud", async () => { throw new AIModelUnavailableException({ details: { status: 429 } }); }),
      provider("local", async () => ({ summary: "local answer", observations: [], recommendation: null, riskLevel: null, confidence: null, modelName: "local-model" })),
    ], onFallback);

    const out = await chain.analyzeDocument(request);
    expect(out.summary).toBe("local answer");
    expect(onFallback).toHaveBeenCalledOnce();
    expect(onFallback.mock.calls[0]![0]).toMatchObject({ from: "cloud", to: "local" });
  });

  it("does not call the fallback when the primary succeeds", async () => {
    const onFallback = vi.fn();
    const local = vi.fn();
    const chain = new FailoverAIServiceAdapter([
      provider("cloud", async () => ({ summary: "cloud answer", observations: [], recommendation: null, riskLevel: null, confidence: null, modelName: "cloud-model" })),
      provider("local", local),
    ], onFallback);

    expect((await chain.analyzeDocument(request)).summary).toBe("cloud answer");
    expect(local).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
  });

  it("re-throws the last error when every provider fails", async () => {
    const chain = new FailoverAIServiceAdapter([
      provider("cloud", async () => { throw new AIModelUnavailableException(); }),
      provider("local", async () => { throw new AnalysisTimeoutException(); }),
    ]);
    expect(await catchAsyncError(() => chain.analyzeDocument(request))).toBeInstanceOf(AnalysisTimeoutException);
  });
});
