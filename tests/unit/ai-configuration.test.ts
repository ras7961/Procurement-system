import { describe, expect, it } from "vitest";
import { InvalidConfigurationException } from "@/entities/exceptions";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";

const base = { MONGODB_URI: "mongodb://localhost:27017", MONGODB_DB_NAME: "t" };

describe("AI settings (LLAMA_*, AI_*)", () => {
  it("has no server configured by default, so the assistant is unavailable until LLAMA_SERVER_URL is set", () => {
    expect(new EnvironmentConfiguration(base).getAISettings()).toEqual({ provider: "llama.cpp", enabled: true, baseUrl: null, modelName: null, timeoutMs: 60000, maxOutputTokens: 2048, probeTimeoutMs: 2000, contextTokens: null, translationTimeoutMs: 60000, translationMaxOutputTokens: 8192 });
  });
  it("reads the configured values", () => {
    const s = new EnvironmentConfiguration({ ...base, LLAMA_SERVER_URL: "http://gpu-box:8080", LLAMA_MODEL_NAME: "my-model.gguf", LLAMA_SERVER_TIMEOUT_MS: "120000", AI_MAX_OUTPUT_TOKENS: "4096", AI_ENABLED: "false" }).getAISettings();
    expect(s).toMatchObject({ baseUrl: "http://gpu-box:8080", modelName: "my-model.gguf", timeoutMs: 120000, maxOutputTokens: 4096, enabled: false });
  });
  it.each([
    [{ LLAMA_SERVER_URL: "gpu-box:8080" }],
    [{ LLAMA_SERVER_URL: "http://gpu-box/path" }],
    [{ LLAMA_SERVER_TIMEOUT_MS: "10" }],
    [{ LLAMA_SERVER_TIMEOUT_MS: "abc" }],
    [{ AI_ENABLED: "maybe" }],
    [{ AI_MAX_OUTPUT_TOKENS: "999999" }],
    [{ AI_HEALTH_TIMEOUT_MS: "5" }],
    [{ AI_HEALTH_TIMEOUT_MS: "60000" }],
    [{ LLAMA_CONTEXT_TOKENS: "100" }],
    [{ LLAMA_CONTEXT_TOKENS: "lots" }],
  ])("rejects invalid values %j without echoing them", (extra) => {
    const configuration = new EnvironmentConfiguration({ ...base, ...extra });
    expect(() => configuration.getAISettings()).toThrow(InvalidConfigurationException);
    expect(JSON.stringify(configuration.validateConfiguration())).not.toContain("gpu-box");
  });
  it("Stage 22: reads the probe timeout and the optional per-request context cap", () => {
    const s = new EnvironmentConfiguration({ ...base, LLAMA_SERVER_URL: "http://gpu-box:8080", AI_HEALTH_TIMEOUT_MS: "750", LLAMA_CONTEXT_TOKENS: "16384" }).getAISettings();
    expect(s).toMatchObject({ probeTimeoutMs: 750, contextTokens: 16384 });
  });
  it("holds no secret: there is no API key setting", () => {
    expect(Object.keys(new EnvironmentConfiguration(base).getAISettings()).join()).not.toMatch(/apikey|api_key|secret|password/i);
  });
});
