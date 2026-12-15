import { AIContextExceededException, AIModelUnavailableException, AIProcessingException, AIResponseValidationException, AnalysisTimeoutException } from "@/entities/exceptions";
import { MAX_TRANSLATION_BATCH_CHARS, MAX_TRANSLATION_BATCH_ITEMS } from "@/entities/AITranslation";
import type { AIAnalysisOutput, AIAnalysisRequest, AIAssistantOutput, AIAssistantRequest, AIFollowUpRequest, AIOperation, AIServiceInterface } from "@/interfaces/services/AIServiceInterface";
import type { AITranslationInterface, AITranslationRequest } from "@/interfaces/services/AITranslationInterface";
import type { CloudAISettings } from "../configuration/EnvironmentConfiguration";
import {
  ASSISTANT_JSON_SCHEMA,
  ASSISTANT_SYSTEM_PROMPT,
  buildAssistantUserMessage,
  buildTranslationUserMessage,
  buildUserMessage,
  MAX_PROMPT_CHARS,
  OUTPUT_JSON_SCHEMA,
  parseAssistantResponse,
  parseResponse,
  parseTranslationResponse,
  SYSTEM_PROMPT,
  TRANSLATION_JSON_SCHEMA,
  TRANSLATION_SYSTEM_PROMPT,
} from "./LlamaServerAIServiceAdapter";

/**
 * Optional PRIMARY AI provider: any cloud endpoint that speaks the OpenAI chat-completions protocol
 * (POST <base>/chat/completions with a Bearer key). The default settings target Google Gemini's free tier through
 * its OpenAI compatibility layer, but Groq, OpenRouter and OpenAI use the same code with a different base URL and model.
 *
 * It reuses the exact prompts, JSON schemas, fenced/untrusted-source discipline and response parsers of the local
 * llama-server adapter, so validation, safety and the "never decide" rules are identical. The local adapter remains
 * the fallback (see FailoverAIServiceAdapter).
 *
 * The API key is sent only in the Authorization header. It never appears in an error message, a log line or an HTTP
 * response; errors carry a status code only.
 */
export interface CloudAdapterOptions {
  /** Injectable for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

export class OpenAICompatibleCloudAIServiceAdapter implements AIServiceInterface, AITranslationInterface {
  readonly #settings: CloudAISettings;
  readonly #fetch: typeof fetch;

  constructor(settings: CloudAISettings, options: CloudAdapterOptions = {}) {
    this.#settings = settings;
    this.#fetch = options.fetchImpl ?? fetch;
  }

  analyzeDocument(request: AIAnalysisRequest) { return this.#run("analyzeDocument", request); }
  compareBids(request: AIAnalysisRequest) { return this.#run("compareBids", request); }
  checkCompliance(request: AIAnalysisRequest) { return this.#run("checkCompliance", request); }
  assessRisk(request: AIAnalysisRequest) { return this.#run("assessRisk", request); }
  answerFollowUp(request: AIFollowUpRequest) { return this.#run("answerFollowUp", request); }
  assistantGuidance(request: AIAssistantRequest) { return this.#runAssistant(request); }

  async translateToAmharic(request: AITranslationRequest): Promise<string[]> {
    const settings = this.#loadSettings();
    const texts = Array.isArray(request?.texts) ? request.texts : [];
    if (texts.length === 0 || texts.length > MAX_TRANSLATION_BATCH_ITEMS) throw new AIContextExceededException({ details: { reason: "translation batch is empty or too large" } });
    if (texts.some((text) => typeof text !== "string" || text.trim() === "")) throw new AIResponseValidationException({ details: { reason: "a text to translate is empty" } });
    if (texts.reduce((total, text) => total + text.length, 0) > MAX_TRANSLATION_BATCH_CHARS) throw new AIContextExceededException({ details: { reason: "translation batch larger than the adapter's character cap" } });

    const messages = [
      { role: "system", content: `${TRANSLATION_SYSTEM_PROMPT}\n\nReturn JSON matching this JSON Schema:\n${JSON.stringify(TRANSLATION_JSON_SCHEMA)}` },
      { role: "user", content: buildTranslationUserMessage(request.kind, texts) },
    ];
    const text = await this.#complete(settings, messages, { maxOutputTokens: settings.translationMaxOutputTokens, timeoutMs: settings.translationTimeoutMs });
    return parseTranslationResponse(text, texts.length);
  }

  async #run(operation: AIOperation, request: AIAnalysisRequest | AIFollowUpRequest): Promise<AIAnalysisOutput> {
    const settings = this.#loadSettings();
    const messages = [
      { role: "system", content: `${SYSTEM_PROMPT}\n\nReturn JSON matching this JSON Schema:\n${JSON.stringify(OUTPUT_JSON_SCHEMA)}` },
      { role: "user", content: buildUserMessage(operation, request) },
    ];
    const text = await this.#complete(settings, messages, { maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.timeoutMs });
    return parseResponse(text, settings.modelName);
  }

  async #runAssistant(request: AIAssistantRequest): Promise<AIAssistantOutput> {
    const settings = this.#loadSettings();
    const messages = [
      { role: "system", content: `${ASSISTANT_SYSTEM_PROMPT}\n\nReturn JSON matching this JSON Schema:\n${JSON.stringify(ASSISTANT_JSON_SCHEMA)}` },
      { role: "user", content: buildAssistantUserMessage(request) },
    ];
    const text = await this.#complete(settings, messages, { maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.timeoutMs });
    return parseAssistantResponse(text, settings.modelName);
  }

  #loadSettings(): CloudAISettings {
    const settings = this.#settings;
    if (!settings.enabled || settings.apiKey.trim() === "" || settings.baseUrl.trim() === "") {
      throw new AIModelUnavailableException({ details: { reason: "cloud AI is not configured" } });
    }
    return settings;
  }

  /** One chat-completions request: size cap, abort timeout, safe error mapping. Returns the raw reply body text. */
  async #complete(settings: CloudAISettings, messages: ReadonlyArray<{ role: string; content: string }>, options: { maxOutputTokens: number; timeoutMs: number }): Promise<string> {
    if (messages.reduce((total, m) => total + m.content.length, 0) > MAX_PROMPT_CHARS) {
      throw new AIContextExceededException({ details: { reason: "request larger than the adapter's character cap" } });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await this.#fetch(`${settings.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
        signal: controller.signal,
        body: JSON.stringify({
          model: settings.modelName,
          stream: false,
          temperature: 0,
          max_tokens: options.maxOutputTokens,
          response_format: { type: "json_object" },
          messages,
        }),
      });
      if (!response.ok) {
        // Missing/expired key, quota, rate limit and provider outages are all "try the fallback" situations.
        if (response.status === 401 || response.status === 403 || response.status === 429 || response.status >= 500) {
          throw new AIModelUnavailableException({ details: { status: response.status } });
        }
        throw new AIProcessingException({ details: { status: response.status } });
      }
      return await response.text();
    } catch (error) {
      if (error instanceof AIModelUnavailableException || error instanceof AIProcessingException || error instanceof AIContextExceededException) throw error;
      if ((error as { name?: string } | null)?.name === "AbortError") throw new AnalysisTimeoutException({ cause: error });
      throw new AIModelUnavailableException({ cause: error }); // DNS failure, TLS error, connection refused, ...
    } finally {
      clearTimeout(timer);
    }
  }
}
