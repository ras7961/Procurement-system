import type { AIStatus } from "@/shared/types/health";
import type { AISettings } from "../configuration/EnvironmentConfiguration";
import { effectiveContext } from "./contextBudget";

/**
 * Stage 22: everything the application learns from the llama-server besides chat completions - its availability (GET /health) and the context
 * ONE request may use (GET /props, cross-checked with GET /slots) - plus an exact token count (POST /tokenize) used only to settle borderline budgets.
 * Provider-specific, so it lives in infrastructure/ai next to the adapter.
 *
 * What llama-server reports (verified against a real llama-server, build b1-f5e6915, see docs/STAGE22_AI_CONTEXT_AND_HEALTH.md):
 *   GET /props -> { default_generation_settings: { n_ctx }, total_slots, ... }
 * `n_ctx` there is ALREADY the context of one slot (started with `-c 8192 -np 4`, it is 2048; `-np 1` gives 8192). Dividing it by `total_slots`
 * again would halve the budget for nothing, so it is used as is. As a defence against a build that reports the total instead, GET /slots
 * (per-slot `n_ctx`) is also read and the SMALLER number wins. Nothing is ever assumed: when neither can be read, the context is "unknown".
 *
 * Caching: a discovered context is kept for CONTEXT_TTL_MS (the server's configuration only changes when it restarts); a failed discovery is
 * remembered for FAILURE_TTL_MS so a broken /props cannot add a probe timeout to every AI request; concurrent callers share one probe;
 * invalidate() drops the cache (called after a connection failure, a 503 or a context-exceeded answer, which is what a restart looks like).
 * The health result is cached for HEALTH_TTL_MS so polling /api/health cannot flood the AI server.
 *
 * Nothing here returns or logs server bodies, model paths or error text: callers only ever see numbers and "available"/"unavailable".
 */
export const CONTEXT_TTL_MS = 5 * 60_000;
export const FAILURE_TTL_MS = 10_000;
export const HEALTH_TTL_MS = 10_000;
const MAX_PROBE_BODY_CHARS = 2_000_000;
/** Sanity bounds for a reported context. Outside them the value is treated as malformed. */
const MIN_PLAUSIBLE_CONTEXT = 64;
const MAX_PLAUSIBLE_CONTEXT = 16_777_216;

export interface DiscoveredContext {
  /** Tokens ONE request can use (per slot). */
  readonly requestTokens: number;
  /** Informational: number of parallel slots the server runs, or null. */
  readonly slots: number | null;
}

export interface LlamaServerStatusOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

type Cached<T> = { value: T; expiresAt: number; baseUrl: string };

export class LlamaServerStatus {
  readonly #settings: () => AISettings;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #context: Cached<DiscoveredContext | null> | null = null;
  #contextInFlight: Promise<DiscoveredContext | null> | null = null;
  #health: Cached<AIStatus> | null = null;
  #healthInFlight: Promise<AIStatus> | null = null;

  constructor(settings: () => AISettings, options: LlamaServerStatusOptions = {}) {
    this.#settings = settings;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#now = options.now ?? Date.now;
  }

  /** Drops the cached context (not the health result): the next call asks the server again. */
  invalidate(): void {
    this.#context = null;
  }

  /**
   * The per-request context in tokens, combined with the optional LLAMA_CONTEXT_TOKENS cap, or null when it cannot be determined.
   * Never throws.
   */
  async getRequestContextTokens(): Promise<number | null> {
    const settings = this.#safeSettings();
    if (settings === null || !settings.enabled || settings.baseUrl === null) return null;
    const discovered = await this.#discover(settings);
    return effectiveContext(discovered?.requestTokens ?? null, settings.contextTokens);
  }

  /** What was discovered (without the operator cap), for tests and diagnostics. Never throws. */
  async discoverContext(): Promise<DiscoveredContext | null> {
    const settings = this.#safeSettings();
    if (settings === null || !settings.enabled || settings.baseUrl === null) return null;
    return this.#discover(settings);
  }

  /** Exact token count of `text` according to the loaded model, or null when /tokenize is unavailable. Never throws. */
  async countTokens(text: string): Promise<number | null> {
    const settings = this.#safeSettings();
    if (settings === null || !settings.enabled || settings.baseUrl === null) return null;
    const body = await this.#postJson(settings, "/tokenize", { content: text, add_special: false });
    const tokens = (body as { tokens?: unknown } | null)?.tokens;
    return Array.isArray(tokens) ? tokens.length : null;
  }

  /** AIHealthProbe: "not_configured" without LLAMA_SERVER_URL or with AI_ENABLED=false; otherwise GET /health. Cached, never throws. */
  async check(): Promise<AIStatus> {
    const settings = this.#safeSettings();
    if (settings === null || !settings.enabled || settings.baseUrl === null) return { status: "not_configured" };
    const now = this.#now();
    if (this.#health !== null && this.#health.baseUrl === settings.baseUrl && this.#health.expiresAt > now) return this.#health.value;
    if (this.#healthInFlight !== null) return this.#healthInFlight;
    const probe = this.#probeHealth(settings).then((value) => {
      this.#health = { value, expiresAt: this.#now() + HEALTH_TTL_MS, baseUrl: settings.baseUrl as string };
      return value;
    });
    this.#healthInFlight = probe;
    try {
      return await probe;
    } finally {
      this.#healthInFlight = null;
    }
  }

  #safeSettings(): AISettings | null {
    try {
      return this.#settings();
    } catch {
      return null; // invalid configuration: reported by the configuration check, never by throwing from here
    }
  }

  async #probeHealth(settings: AISettings): Promise<AIStatus> {
    const started = this.#now();
    const response = await this.#request(settings, "/health", { method: "GET" });
    // llama-server answers 200 {"status":"ok"} when ready and 503 while the model is loading.
    if (response === null || response.status !== 200) return { status: "unavailable" };
    return { status: "available", latencyMs: Math.max(0, this.#now() - started) };
  }

  async #discover(settings: AISettings): Promise<DiscoveredContext | null> {
    const baseUrl = settings.baseUrl as string;
    const now = this.#now();
    if (this.#context !== null && this.#context.baseUrl === baseUrl && this.#context.expiresAt > now) return this.#context.value;
    if (this.#contextInFlight !== null) return this.#contextInFlight;
    const probe = this.#probeContext(settings).then((value) => {
      this.#context = { value, expiresAt: this.#now() + (value === null ? FAILURE_TTL_MS : CONTEXT_TTL_MS), baseUrl };
      return value;
    });
    this.#contextInFlight = probe;
    try {
      return await probe;
    } finally {
      this.#contextInFlight = null;
    }
  }

  async #probeContext(settings: AISettings): Promise<DiscoveredContext | null> {
    const props = (await this.#getJson(settings, "/props")) as { default_generation_settings?: { n_ctx?: unknown }; total_slots?: unknown } | null;
    const reported = plausibleContext(props?.default_generation_settings?.n_ctx);
    if (reported === null) return null; // missing, malformed or implausible: unknown, nothing is invented
    let perRequest = reported;
    // Defence in depth: if /slots is available, no request may be assumed to get more than the smallest slot has.
    const slots = (await this.#getJson(settings, "/slots")) as unknown;
    if (Array.isArray(slots)) {
      for (const slot of slots) {
        const value = plausibleContext((slot as { n_ctx?: unknown } | null)?.n_ctx);
        if (value !== null && value < perRequest) perRequest = value;
      }
    }
    const totalSlots = typeof props?.total_slots === "number" && Number.isInteger(props.total_slots) && props.total_slots > 0 && props.total_slots < 4096 ? props.total_slots : null;
    return { requestTokens: perRequest, slots: totalSlots };
  }

  async #getJson(settings: AISettings, path: string): Promise<unknown | null> {
    const response = await this.#request(settings, path, { method: "GET" });
    return this.#readJson(response);
  }

  async #postJson(settings: AISettings, path: string, body: unknown): Promise<unknown | null> {
    const response = await this.#request(settings, path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return this.#readJson(response);
  }

  async #readJson(response: Response | null): Promise<unknown | null> {
    if (response === null || !response.ok) return null;
    try {
      const text = await response.text();
      if (text.length > MAX_PROBE_BODY_CHARS) return null;
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  }

  /** One short request. null on any failure (connection, timeout). A connection failure also drops the cached context (the server may have restarted). */
  async #request(settings: AISettings, path: string, init: RequestInit): Promise<Response | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), settings.probeTimeoutMs);
    try {
      return await this.#fetch(`${settings.baseUrl}${path}`, { ...init, signal: controller.signal });
    } catch {
      this.invalidate();
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

function plausibleContext(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_PLAUSIBLE_CONTEXT && value <= MAX_PLAUSIBLE_CONTEXT ? value : null;
}
