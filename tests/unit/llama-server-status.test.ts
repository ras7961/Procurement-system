import { describe, expect, it } from "vitest";
import { CONTEXT_TTL_MS, FAILURE_TTL_MS, HEALTH_TTL_MS, LlamaServerStatus } from "@/infrastructure/ai/LlamaServerStatus";
import type { AISettings } from "@/infrastructure/configuration/EnvironmentConfiguration";

const base: AISettings = { provider: "llama.cpp", enabled: true, baseUrl: "http://llama.test:8080", modelName: null, timeoutMs: 1000, maxOutputTokens: 512, probeTimeoutMs: 200, contextTokens: null, translationTimeoutMs: 1000, translationMaxOutputTokens: 2048 };
const json = (value: unknown, status = 200) => new Response(typeof value === "string" ? value : JSON.stringify(value), { status });

/** A scripted fetch: `routes` maps a path to a handler; every call is recorded. */
function harness(routes: Record<string, () => Response | Promise<Response>>, settings: Partial<AISettings> = {}) {
  const calls: string[] = [];
  let clock = 1_000_000;
  let current: AISettings = { ...base, ...settings };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push(path);
    const handler = routes[path];
    if (handler === undefined) return new Response("", { status: 404 });
    if (init?.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return handler();
  }) as unknown as typeof fetch;
  const status = new LlamaServerStatus(() => current, { fetchImpl, now: () => clock });
  return { status, calls, advance: (ms: number) => { clock += ms; }, setSettings: (s: Partial<AISettings>) => { current = { ...current, ...s }; } };
}
const props = (n_ctx: unknown, total_slots: unknown = 1) => () => json({ default_generation_settings: { n_ctx }, total_slots, model_path: "/private/models/m.gguf" });
const slots = (...ctx: number[]) => () => json(ctx.map((n_ctx, id) => ({ id, n_ctx })));

describe("LlamaServerStatus: context discovery", () => {
  it("reads the per-request context from /props (n_ctx is already per slot: it is NOT divided by total_slots again)", async () => {
    const { status } = harness({ "/props": props(2048, 4), "/slots": slots(2048, 2048, 2048, 2048) });
    expect(await status.getRequestContextTokens()).toBe(2048);
    expect(await status.discoverContext()).toEqual({ requestTokens: 2048, slots: 4 });
  });

  it("uses the smaller per-slot context from /slots when /props reports more (a build that reports the total)", async () => {
    const { status } = harness({ "/props": props(8192, 4), "/slots": slots(2048, 2048, 2048, 2048) });
    expect(await status.getRequestContextTokens()).toBe(2048);
  });

  it("still works when /slots is not available", async () => {
    const { status } = harness({ "/props": props(4096, 2) });
    expect(await status.getRequestContextTokens()).toBe(4096);
  });

  it("returns null (unknown) when the context is missing, malformed or implausible; nothing is invented", async () => {
    for (const body of [() => json({ default_generation_settings: {} }), () => json({}), () => json("<<not json"), () => json([1, 2]), props("8192"), props(-5), props(0), props(12), props(1.5), props(Number.MAX_SAFE_INTEGER)]) {
      const { status } = harness({ "/props": body });
      expect(await status.getRequestContextTokens()).toBeNull();
    }
  });

  it("returns null when /props answers an error status, is unreachable, or times out", async () => {
    expect(await harness({ "/props": () => json({}, 500) }).status.getRequestContextTokens()).toBeNull();
    expect(await harness({}).status.getRequestContextTokens()).toBeNull(); // 404
    expect(await harness({ "/props": () => { throw new TypeError("fetch failed ECONNREFUSED 127.0.0.1"); } }).status.getRequestContextTokens()).toBeNull();
    const aborting = harness({ "/props": () => { throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" }); } });
    expect(await aborting.status.getRequestContextTokens()).toBeNull(); // a real timeout over HTTP is covered in tests/integration/llama-server-http-adapter.test.ts
  });

  it("applies the operator cap: it lowers a discovered value and is the fallback when nothing can be read", async () => {
    expect(await harness({ "/props": props(8192) }, { contextTokens: 4096 }).status.getRequestContextTokens()).toBe(4096);
    expect(await harness({ "/props": props(2048) }, { contextTokens: 4096 }).status.getRequestContextTokens()).toBe(2048);
    expect(await harness({ "/props": () => json("<<") }, { contextTokens: 6000 }).status.getRequestContextTokens()).toBe(6000);
  });

  it("does not query a server that is not configured or is disabled", async () => {
    const none = harness({ "/props": props(4096) }, { baseUrl: null });
    expect(await none.status.getRequestContextTokens()).toBeNull();
    const off = harness({ "/props": props(4096) }, { enabled: false });
    expect(await off.status.getRequestContextTokens()).toBeNull();
    expect(none.calls).toEqual([]);
    expect(off.calls).toEqual([]);
  });

  it("treats unreadable settings as unknown instead of throwing", async () => {
    const status = new LlamaServerStatus(() => { throw new Error("invalid configuration"); }, { fetchImpl: (async () => json({})) as unknown as typeof fetch });
    expect(await status.getRequestContextTokens()).toBeNull();
    expect(await status.check()).toEqual({ status: "not_configured" });
  });
});

describe("LlamaServerStatus: cache and refresh", () => {
  it("queries /props once for many requests, and concurrent requests share one probe", async () => {
    const { status, calls } = harness({ "/props": props(4096), "/slots": slots(4096) });
    await Promise.all([status.getRequestContextTokens(), status.getRequestContextTokens(), status.getRequestContextTokens()]);
    await status.getRequestContextTokens();
    expect(calls.filter((c) => c === "/props")).toHaveLength(1);
  });

  it("asks again after the cache lifetime (a restarted server with a new context is picked up)", async () => {
    let n_ctx = 4096;
    const { status, advance, calls } = harness({ "/props": () => json({ default_generation_settings: { n_ctx }, total_slots: 1 }) });
    expect(await status.getRequestContextTokens()).toBe(4096);
    n_ctx = 16384;
    advance(CONTEXT_TTL_MS - 1);
    expect(await status.getRequestContextTokens()).toBe(4096);
    advance(2);
    expect(await status.getRequestContextTokens()).toBe(16384);
    expect(calls.filter((c) => c === "/props")).toHaveLength(2);
  });

  it("asks again immediately after invalidate()", async () => {
    let n_ctx = 4096;
    const { status, calls } = harness({ "/props": () => json({ default_generation_settings: { n_ctx }, total_slots: 1 }) });
    await status.getRequestContextTokens();
    n_ctx = 2048;
    status.invalidate();
    expect(await status.getRequestContextTokens()).toBe(2048);
    expect(calls.filter((c) => c === "/props")).toHaveLength(2);
  });

  it("remembers a failed discovery only briefly, so a broken /props adds no probe to every request but recovery is quick", async () => {
    let up = false;
    const { status, advance, calls } = harness({ "/props": () => (up ? json({ default_generation_settings: { n_ctx: 4096 } }) : json({}, 500)) });
    expect(await status.getRequestContextTokens()).toBeNull();
    expect(await status.getRequestContextTokens()).toBeNull();
    expect(calls.filter((c) => c === "/props")).toHaveLength(1);
    up = true;
    advance(FAILURE_TTL_MS + 1);
    expect(await status.getRequestContextTokens()).toBe(4096);
  });

  it("drops the cache when the configured server changes", async () => {
    const { status, setSettings, calls } = harness({ "/props": props(4096) });
    await status.getRequestContextTokens();
    setSettings({ baseUrl: "http://other.test:8080" });
    await status.getRequestContextTokens();
    expect(calls.filter((c) => c === "/props")).toHaveLength(2);
  });

  it("a connection failure on a probe invalidates the cached context (the server may have restarted)", async () => {
    let down = false;
    const { status, calls } = harness({
      "/props": () => json({ default_generation_settings: { n_ctx: 4096 } }),
      "/health": () => { if (down) throw new TypeError("fetch failed"); return json({ status: "ok" }); },
    });
    await status.getRequestContextTokens();
    down = true;
    await status.check();
    await status.getRequestContextTokens();
    expect(calls.filter((c) => c === "/props")).toHaveLength(2);
  });
});

describe("LlamaServerStatus: exact token count", () => {
  it("returns the token count from /tokenize, or null when it is unavailable or malformed", async () => {
    expect(await harness({ "/tokenize": () => json({ tokens: [1, 2, 3] }) }).status.countTokens("abc")).toBe(3);
    expect(await harness({}).status.countTokens("abc")).toBeNull();
    expect(await harness({ "/tokenize": () => json({ tokens: "x" }) }).status.countTokens("abc")).toBeNull();
    expect(await harness({ "/tokenize": () => json("<<") }).status.countTokens("abc")).toBeNull();
  });
});

describe("LlamaServerStatus: health", () => {
  it("is available when /health answers 200", async () => {
    const out = await harness({ "/health": () => json({ status: "ok" }) }).status.check();
    expect(out.status).toBe("available");
    expect(out.latencyMs).toBeGreaterThanOrEqual(0);
  });
  it("is unavailable while the model loads (503), on other errors, when unreachable and on timeout", async () => {
    expect((await harness({ "/health": () => json({ error: "loading" }, 503) }).status.check()).status).toBe("unavailable");
    expect((await harness({ "/health": () => json({}, 500) }).status.check()).status).toBe("unavailable");
    expect((await harness({ "/health": () => { throw new TypeError("fetch failed"); } }).status.check()).status).toBe("unavailable");
    expect((await harness({ "/health": () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); } }).status.check()).status).toBe("unavailable");
  });
  it("is not_configured without a URL or with AI disabled, and makes no request", async () => {
    const a = harness({ "/health": () => json({}) }, { baseUrl: null });
    const b = harness({ "/health": () => json({}) }, { enabled: false });
    expect(await a.status.check()).toEqual({ status: "not_configured" });
    expect(await b.status.check()).toEqual({ status: "not_configured" });
    expect([...a.calls, ...b.calls]).toEqual([]);
  });
  it("is cached, so polling cannot flood the AI server, and re-checked after the cache lifetime", async () => {
    let ok = true;
    const { status, advance, calls } = harness({ "/health": () => (ok ? json({ status: "ok" }) : json({}, 503)) });
    await Promise.all([status.check(), status.check(), status.check()]);
    await status.check();
    expect(calls.filter((c) => c === "/health")).toHaveLength(1);
    ok = false;
    advance(HEALTH_TTL_MS + 1);
    expect((await status.check()).status).toBe("unavailable");
    expect(calls.filter((c) => c === "/health")).toHaveLength(2);
  });
  it("never puts server text, paths or errors in the result", async () => {
    const out = await harness({ "/health": () => json({ error: { message: "C:\\models\\secret.gguf failed" } }, 500) }).status.check();
    expect(JSON.stringify(out)).toBe('{"status":"unavailable"}');
  });
});
