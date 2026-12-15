import { randomBytes } from "node:crypto";
import { z } from "zod";
import { InvalidConfigurationException, MissingConfigurationException } from "@/entities/exceptions";
import type { ConfigurationStatus } from "@/shared/types/health";

/**
 * ODD: infrastructure.EnvironmentConfiguration
 *
 * Reads environment variables, validates them once, and gives the rest of the
 * infrastructure typed, validated access. Secrets are never hard-coded; they come
 * only from the environment (.env.local in development).
 *
 * Validation problems are reported by setting name only. Values are never
 * included, so reports are safe to log or return from the health endpoint.
 */

export type AppEnvironment = "development" | "test" | "production";

/** Authentication tokens. See the JWT_* variables in .env.example. */
export const JWT_SECRET_MIN_LENGTH = 32;
export const JWT_TTL_MIN_SECONDS = 60;
export const JWT_TTL_MAX_SECONDS = 3600;
export const JWT_TTL_DEFAULT_SECONDS = 3600;
/** Stage 20: the absolute session lifetime. The idle timeout above is renewed by activity; this one never is. */
export const SESSION_MAX_LIFETIME_DEFAULT_SECONDS = 8 * 60 * 60;

/** AI decision support (llama.cpp `llama-server`). See LLAMA_* and AI_* in the README. No API key is needed or stored: llama-server runs locally. */
export const AI_TIMEOUT_DEFAULT_MS = 60000;
export const AI_MAX_OUTPUT_TOKENS_DEFAULT = 2048;
/** Stage 22: timeout of the short llama-server probes (/health, /props, /slots, /tokenize). Much shorter than the analysis timeout. */
export const AI_HEALTH_TIMEOUT_DEFAULT_MS = 2000;
/** English → Amharic translation is token-heavy (Amharic costs more tokens per character), so it reserves a larger reply budget. */
export const AI_TRANSLATION_MAX_OUTPUT_TOKENS_DEFAULT = 8192;
export const AI_TRANSLATION_TIMEOUT_DEFAULT_MS = 60000;

/** The application's own origin, used to reject cross-site requests (CSRF). See APP_ORIGIN in .env.example. */
export const DEFAULT_APP_ORIGIN = "http://localhost:3000";

/**
 * Cloud AI (optional, recommended for speed): any OpenAI-compatible chat-completions endpoint. The defaults target
 * Google Gemini's free tier through its OpenAI compatibility layer, so only CLOUD_AI_API_KEY is required to turn it on.
 * The local llama-server stays as the fallback when the cloud is unavailable, rate-limited or slow.
 */
export const CLOUD_AI_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
export const CLOUD_AI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const CLOUD_AI_TIMEOUT_DEFAULT_MS = 60000;
export const CLOUD_AI_MAX_OUTPUT_TOKENS_DEFAULT = 2048;

/** True for a bare http(s) origin: scheme, host and optional port, with no path, query or trailing slash. */
function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.origin === value;
  } catch {
    return false;
  }
}

const PLACEHOLDER_SECRET = /change.?me|replace|placeholder|your[-_ ]?(secret|key)|example|secret.?secret|password/i;

/** A secret that is long enough but obviously not random (a placeholder, or very few distinct characters). */
function isWeakSecret(secret: string): boolean {
  return PLACEHOLDER_SECRET.test(secret) || new Set(secret).size < 10;
}

const configurationSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    LOG_LEVEL: z.enum(["info", "warn", "error"]).default("info"),
    MONGODB_URI: z
      .string()
      .min(1, "is required")
      .refine((value) => /^mongodb(\+srv)?:\/\//.test(value), "must start with mongodb:// or mongodb+srv://"),
    MONGODB_DB_NAME: z.string().min(1, "is required"),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
    // Required in production (see the rule below). Optional elsewhere: a temporary secret is generated.
    JWT_SECRET: z.string().min(JWT_SECRET_MIN_LENGTH, `must be at least ${JWT_SECRET_MIN_LENGTH} characters`).optional(),
    // Required in production (see the rule below). Elsewhere it defaults to DEFAULT_APP_ORIGIN.
    APP_ORIGIN: z
      .string()
      .refine(isHttpOrigin, "must be an origin such as https://procurement.example.org (no path, no trailing slash)")
      .optional(),
    // Stage 6E: the user ids allowed to assign/revoke award approval authority (comma-separated). Optional: unset or invalid means CLOSED. See getAwardAuthorityAdministratorIds().
    AWARD_AUTHORITY_ADMIN_USER_IDS: z.string().optional(),
    // AI decision support (llama.cpp llama-server). All optional: without LLAMA_SERVER_URL (or with AI_ENABLED=false) the AI assistant reports "unavailable" and the rest of the system works.
    LLAMA_SERVER_URL: z
      .string()
      .refine(isHttpOrigin, "must be an origin such as http://localhost:8080 (no path, no trailing slash)")
      .optional(),
    LLAMA_MODEL_NAME: z.string().trim().min(1, "must not be empty").max(100, "must be at most 100 characters").optional(),
    LLAMA_SERVER_TIMEOUT_MS: z.coerce.number().int("must be a whole number of milliseconds").min(1000, "must be at least 1000").max(300000, "must be at most 300000").default(AI_TIMEOUT_DEFAULT_MS),
    AI_ENABLED: z.enum(["true", "false"], { message: "must be true or false" }).default("true"),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int("must be a whole number").min(256, "must be at least 256").max(8192, "must be at most 8192").default(AI_MAX_OUTPUT_TOKENS_DEFAULT),
    // Stage 22: short timeout for the llama-server probes behind /api/health and the context discovery.
    AI_HEALTH_TIMEOUT_MS: z.coerce.number().int("must be a whole number of milliseconds").min(200, "must be at least 200").max(10000, "must be at most 10000").default(AI_HEALTH_TIMEOUT_DEFAULT_MS),
    // Stage 22 (optional): the context, in tokens, ONE request may use. Caps what /props reports, and is the fallback when /props cannot be read. Unset: only /props is used.
    LLAMA_CONTEXT_TOKENS: z.coerce.number().int("must be a whole number of tokens").min(512, "must be at least 512").max(2097152, "must be at most 2097152").optional(),
    // English → Amharic translation: a larger reply budget (Amharic is token-heavy) and its own timeout. Optional; defaults are safe.
    AI_TRANSLATION_MAX_OUTPUT_TOKENS: z.coerce.number().int("must be a whole number").min(256, "must be at least 256").max(8192, "must be at most 8192").default(AI_TRANSLATION_MAX_OUTPUT_TOKENS_DEFAULT),
    AI_TRANSLATION_TIMEOUT_MS: z.coerce.number().int("must be a whole number of milliseconds").min(1000, "must be at least 1000").max(300000, "must be at most 300000").default(AI_TRANSLATION_TIMEOUT_DEFAULT_MS),
    // Cloud AI (optional, primary when configured): any OpenAI-compatible endpoint. Without a key the local llama-server is used alone.
    CLOUD_AI_ENABLED: z.enum(["true", "false"], { message: "must be true or false" }).default("true"),
    CLOUD_AI_BASE_URL: z
      .string()
      .refine((value) => /^https?:\/\/[^\s]+$/.test(value), "must be an http(s) URL such as https://generativelanguage.googleapis.com/v1beta/openai")
      .optional(),
    CLOUD_AI_API_KEY: z.string().trim().min(1, "must not be empty").optional(),
    CLOUD_AI_MODEL: z.string().trim().min(1, "must not be empty").max(200, "must be at most 200 characters").optional(),
    CLOUD_AI_TIMEOUT_MS: z.coerce.number().int("must be a whole number of milliseconds").min(1000, "must be at least 1000").max(300000, "must be at most 300000").default(CLOUD_AI_TIMEOUT_DEFAULT_MS),
    CLOUD_AI_MAX_OUTPUT_TOKENS: z.coerce.number().int("must be a whole number").min(256, "must be at least 256").max(8192, "must be at most 8192").default(CLOUD_AI_MAX_OUTPUT_TOKENS_DEFAULT),
    CLOUD_AI_TRANSLATION_MAX_OUTPUT_TOKENS: z.coerce.number().int("must be a whole number").min(256, "must be at least 256").max(8192, "must be at most 8192").default(AI_TRANSLATION_MAX_OUTPUT_TOKENS_DEFAULT),
    CLOUD_AI_TRANSLATION_TIMEOUT_MS: z.coerce.number().int("must be a whole number of milliseconds").min(1000, "must be at least 1000").max(300000, "must be at most 300000").default(AI_TRANSLATION_TIMEOUT_DEFAULT_MS),
    JWT_ISSUER: z.string().min(1, "must not be empty").default("procurement-system"),
    JWT_AUDIENCE: z.string().min(1, "must not be empty").default("procurement-system-api"),
    JWT_ACCESS_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int("must be a whole number of seconds")
      .min(JWT_TTL_MIN_SECONDS, `must be at least ${JWT_TTL_MIN_SECONDS} seconds`)
      .max(JWT_TTL_MAX_SECONDS, `must be at most ${JWT_TTL_MAX_SECONDS} seconds (the idle timeout)`)
      .default(JWT_TTL_DEFAULT_SECONDS),
    // Stage 20: absolute limit from sign-in, never extended by activity. Capped at the 8-hour policy.
    JWT_SESSION_MAX_LIFETIME_SECONDS: z.coerce
      .number()
      .int("must be a whole number of seconds")
      .min(JWT_TTL_MIN_SECONDS, `must be at least ${JWT_TTL_MIN_SECONDS} seconds`)
      .max(SESSION_MAX_LIFETIME_DEFAULT_SECONDS, `must be at most ${SESSION_MAX_LIFETIME_DEFAULT_SECONDS} seconds (8 hours)`)
      .default(SESSION_MAX_LIFETIME_DEFAULT_SECONDS),
  })
  .superRefine((configuration, context) => {
    if (configuration.JWT_ACCESS_TOKEN_TTL_SECONDS > configuration.JWT_SESSION_MAX_LIFETIME_SECONDS) {
      context.addIssue({ code: "custom", path: ["JWT_SESSION_MAX_LIFETIME_SECONDS"], message: "must not be shorter than JWT_ACCESS_TOKEN_TTL_SECONDS (the idle timeout)" });
    }
    if (configuration.NODE_ENV !== "production") return;
    if (configuration.APP_ORIGIN === undefined) {
      context.addIssue({ code: "custom", path: ["APP_ORIGIN"], message: "is required in production" });
    }
    if (configuration.JWT_SECRET === undefined) {
      context.addIssue({ code: "custom", path: ["JWT_SECRET"], message: "is required in production" });
    } else if (isWeakSecret(configuration.JWT_SECRET)) {
      context.addIssue({ code: "custom", path: ["JWT_SECRET"], message: "is too weak for production: use a long random value" });
    }
  });

export type AppConfiguration = z.infer<typeof configurationSchema>;

/**
 * Validated settings for JwtTokenService. `secret` is not enumerable, so logging or
 * serializing the object never prints it.
 */
export interface JwtSettings {
  readonly secret: string;
  readonly issuer: string;
  readonly audience: string;
  /** The idle timeout: renewed by activity (Stage 20). Named "access token TTL" since Stage 1. */
  readonly accessTokenTtlSeconds: number;
  /** Stage 20: the absolute session lifetime from sign-in; never extended. Optional so older settings objects keep working (default 8 h). */
  readonly sessionMaxLifetimeSeconds?: number;
  /** "ephemeral" means JWT_SECRET was not set (development/test only): tokens stop working on restart. */
  readonly secretSource: "environment" | "ephemeral";
}

/** ODD AIModelConfiguration (getModelProvider, getModelName, getModelEndpoint, getGenerationSettings), combined here. */
export interface AISettings {
  readonly provider: "llama.cpp";
  /** false when AI_ENABLED=false: the AI assistant is then "unavailable" whatever else is configured. */
  readonly enabled: boolean;
  /** The llama-server origin. null when LLAMA_SERVER_URL is not set: the AI assistant is then "unavailable" (nothing is assumed). */
  readonly baseUrl: string | null;
  /** Optional label for records and the screen only (llama-server serves whichever model it was started with). */
  readonly modelName: string | null;
  readonly timeoutMs: number;
  readonly maxOutputTokens: number;
  /** Stage 22: timeout of the short probes (health, /props). */
  readonly probeTimeoutMs: number;
  /** Stage 22: operator-declared per-request context (tokens), or null. A cap on what /props reports and the fallback when /props is unavailable. */
  readonly contextTokens: number | null;
  /** English → Amharic translation: its own timeout and (larger) reply budget. */
  readonly translationTimeoutMs: number;
  readonly translationMaxOutputTokens: number;
}

/**
 * Cloud AI settings (optional primary provider). Any OpenAI-compatible chat-completions endpoint works
 * (Gemini's OpenAI layer by default, or Groq/OpenRouter/OpenAI). `null` means no cloud AI is configured.
 */
export interface CloudAISettings {
  readonly provider: "openai-compatible";
  readonly enabled: boolean;
  /** Full base URL including the API version path; `/chat/completions` is appended. No trailing slash. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly modelName: string;
  readonly timeoutMs: number;
  readonly maxOutputTokens: number;
  readonly translationTimeoutMs: number;
  readonly translationMaxOutputTokens: number;
}

type EnvironmentSource = Readonly<Record<string, string | undefined>>;

export class EnvironmentConfiguration {
  private readonly source: EnvironmentSource;
  private loaded: AppConfiguration | null = null;
  private ephemeralSecret: string | null = null;

  constructor(source: EnvironmentSource = process.env) {
    // Treat empty strings (e.g. "MONGODB_URI=" in a copied .env.example) as unset.
    this.source = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  }

  /** Validates and returns the full configuration. Throws InvalidConfigurationException. */
  loadConfiguration(): AppConfiguration {
    if (this.loaded) return this.loaded;

    const result = configurationSchema.safeParse(this.source);
    if (!result.success) {
      throw new InvalidConfigurationException(describeIssues(result.error.issues));
    }
    this.loaded = result.data;
    return this.loaded;
  }

  /**
   * The JWT settings. Throws InvalidConfigurationException when the configuration is invalid
   * (in production that includes a missing or weak JWT_SECRET).
   *
   * Outside production, a missing JWT_SECRET is replaced by a random secret that lives only in
   * this process. There is no fixed fallback secret anywhere.
   */
  getJwtSettings(): JwtSettings {
    const configuration = this.loadConfiguration();
    let secret = configuration.JWT_SECRET;
    let secretSource: JwtSettings["secretSource"] = "environment";
    if (secret === undefined) {
      this.ephemeralSecret ??= randomBytes(48).toString("base64url");
      secret = this.ephemeralSecret;
      secretSource = "ephemeral";
    }
    const settings = {
      issuer: configuration.JWT_ISSUER,
      audience: configuration.JWT_AUDIENCE,
      accessTokenTtlSeconds: configuration.JWT_ACCESS_TOKEN_TTL_SECONDS,
      sessionMaxLifetimeSeconds: configuration.JWT_SESSION_MAX_LIFETIME_SECONDS,
      secretSource,
    };
    return Object.defineProperty(settings, "secret", { value: secret, enumerable: false }) as JwtSettings;
  }

  /**
   * The one origin from which state-changing requests are accepted (Origin check against CSRF).
   * Throws InvalidConfigurationException when the configuration is invalid; in production that
   * includes a missing or malformed APP_ORIGIN.
   */
  getAppOrigin(): string {
    return this.loadConfiguration().APP_ORIGIN ?? DEFAULT_APP_ORIGIN;
  }

  /**
   * Stage 6E: the explicit allow-list of user ids who may assign and revoke award approval authority (AWARD_AUTHORITY_ADMIN_USER_IDS,
   * comma-separated). FAILS CLOSED: unset, empty, malformed (any entry that is not a plain id) or an unreadable configuration all
   * give an EMPTY list, which means nobody. It never throws, and a role never counts: only named users do.
   */
  getAwardAuthorityAdministratorIds(): readonly string[] {
    let raw: string | undefined;
    try {
      raw = this.loadConfiguration().AWARD_AUTHORITY_ADMIN_USER_IDS;
    } catch {
      return [];
    }
    if (raw === undefined || raw.trim() === "") return [];
    const ids = raw.split(",").map((part) => part.trim());
    if (ids.length > 20 || !ids.every((id) => /^[A-Za-z0-9._:-]{1,100}$/.test(id))) return [];
    return [...new Set(ids)];
  }

  /** The AI provider settings. Throws InvalidConfigurationException when the configuration is invalid. */
  getAISettings(): AISettings {
    const c = this.loadConfiguration();
    return { provider: "llama.cpp", enabled: c.AI_ENABLED === "true", baseUrl: c.LLAMA_SERVER_URL ?? null, modelName: c.LLAMA_MODEL_NAME ?? null, timeoutMs: c.LLAMA_SERVER_TIMEOUT_MS, maxOutputTokens: c.AI_MAX_OUTPUT_TOKENS, probeTimeoutMs: c.AI_HEALTH_TIMEOUT_MS, contextTokens: c.LLAMA_CONTEXT_TOKENS ?? null, translationTimeoutMs: c.AI_TRANSLATION_TIMEOUT_MS, translationMaxOutputTokens: c.AI_TRANSLATION_MAX_OUTPUT_TOKENS };
  }

  /**
   * The cloud AI settings, or null when cloud AI is off or no API key is set. This never throws: an unreadable
   * configuration simply means "no cloud AI", and the app falls back to the local llama-server.
   * The API key is never logged or returned by any HTTP endpoint.
   */
  getCloudAISettings(): CloudAISettings | null {
    let c: AppConfiguration;
    try {
      c = this.loadConfiguration();
    } catch {
      return null;
    }
    if (c.CLOUD_AI_ENABLED !== "true" || c.CLOUD_AI_API_KEY === undefined) return null;
    return {
      provider: "openai-compatible",
      enabled: true,
      baseUrl: (c.CLOUD_AI_BASE_URL ?? CLOUD_AI_DEFAULT_BASE_URL).replace(/\/+$/, ""),
      apiKey: c.CLOUD_AI_API_KEY,
      modelName: c.CLOUD_AI_MODEL ?? CLOUD_AI_DEFAULT_MODEL,
      timeoutMs: c.CLOUD_AI_TIMEOUT_MS,
      maxOutputTokens: c.CLOUD_AI_MAX_OUTPUT_TOKENS,
      translationTimeoutMs: c.CLOUD_AI_TRANSLATION_TIMEOUT_MS,
      translationMaxOutputTokens: c.CLOUD_AI_TRANSLATION_MAX_OUTPUT_TOKENS,
    };
  }

  /** Returns a raw value, or undefined when it is not set. */
  getValue(key: string): string | undefined {
    return this.source[key];
  }

  /** Returns a raw value, or throws MissingConfigurationException. */
  getRequiredValue(key: string): string {
    const value = this.getValue(key);
    if (value === undefined) throw new MissingConfigurationException(key);
    return value;
  }

  /** Non-throwing validation, suitable for the health check. */
  validateConfiguration(): ConfigurationStatus {
    const result = configurationSchema.safeParse(this.source);
    return result.success ? { valid: true, issues: [] } : { valid: false, issues: describeIssues(result.error.issues) };
  }

  /** Works even when the rest of the configuration is invalid. */
  getEnvironment(): AppEnvironment {
    const value = this.getValue("NODE_ENV");
    return value === "production" || value === "test" ? value : "development";
  }

  isProduction(): boolean {
    return this.getEnvironment() === "production";
  }
}

function describeIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string[] {
  return issues.map((issue) => `${issue.path.map(String).join(".") || "configuration"}: ${issue.message}`);
}
