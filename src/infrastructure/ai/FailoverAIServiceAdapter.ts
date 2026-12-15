import type { AIAnalysisRequest, AIAssistantRequest, AIFollowUpRequest, AIServiceInterface } from "@/interfaces/services/AIServiceInterface";
import type { AITranslationInterface, AITranslationRequest } from "@/interfaces/services/AITranslationInterface";

/** One provider in the chain. Every provider must implement both the analysis and the translation contracts. */
export interface AIProvider {
  /** Short, non-secret label used only in the fallback log line ("cloud", "local"). */
  name: string;
  ai: AIServiceInterface & AITranslationInterface;
}

export interface AIFallbackEvent {
  from: string;
  to: string;
  error: unknown;
}

/**
 * Tries each provider in order and returns the first successful answer. This is how the cloud AI becomes the primary
 * provider while the local llama-server stays the fallback: if the cloud is unreachable, rate-limited, times out,
 * rejects the key or returns an invalid reply, the next provider is asked instead.
 *
 * The last error is re-thrown when every provider fails, so callers still see the normal AI exceptions.
 * The fallback callback receives provider names and the error object only; it must not log prompts or documents.
 */
export class FailoverAIServiceAdapter implements AIServiceInterface, AITranslationInterface {
  readonly #providers: ReadonlyArray<AIProvider>;
  readonly #onFallback: ((event: AIFallbackEvent) => void) | undefined;

  constructor(providers: ReadonlyArray<AIProvider>, onFallback?: (event: AIFallbackEvent) => void) {
    if (providers.length === 0) throw new Error("FailoverAIServiceAdapter needs at least one provider");
    this.#providers = providers;
    this.#onFallback = onFallback;
  }

  analyzeDocument(request: AIAnalysisRequest) { return this.#run((ai) => ai.analyzeDocument(request)); }
  compareBids(request: AIAnalysisRequest) { return this.#run((ai) => ai.compareBids(request)); }
  checkCompliance(request: AIAnalysisRequest) { return this.#run((ai) => ai.checkCompliance(request)); }
  assessRisk(request: AIAnalysisRequest) { return this.#run((ai) => ai.assessRisk(request)); }
  answerFollowUp(request: AIFollowUpRequest) { return this.#run((ai) => ai.answerFollowUp(request)); }
  assistantGuidance(request: AIAssistantRequest) { return this.#run((ai) => ai.assistantGuidance(request)); }
  translateToAmharic(request: AITranslationRequest) { return this.#run((ai) => ai.translateToAmharic(request)); }

  async #run<T>(call: (ai: AIProvider["ai"]) => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let index = 0; index < this.#providers.length; index += 1) {
      const provider = this.#providers[index]!;
      try {
        return await call(provider.ai);
      } catch (error) {
        lastError = error;
        const next = this.#providers[index + 1];
        if (next === undefined) break;
        this.#onFallback?.({ from: provider.name, to: next.name, error });
      }
    }
    throw lastError;
  }
}
