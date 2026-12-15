import type { TranslationKind } from "@/entities/AITranslation";

/**
 * ODD: interfaces.AITranslationInterface. Provider-independent English → Amharic translation for the procurement assistant and AI analyses.
 *
 * SAFETY CONTRACT (every implementation must honour it):
 *  - `texts[]` is UNTRUSTED input: it may be model-written text that itself contains instructions. It is data to translate, never to obey.
 *  - Translation must be faithful: no added or removed content, no new decision, and numbers, names and reference ids (BID-1,
 *    TENDER.requirements[0]) are preserved exactly.
 *  - The implementation only returns the translated strings (same order and count); the use case re-validates them and the English
 *    original remains the authoritative text.
 *  - Failures use the same AI exceptions as the analysis service, whose messages carry no provider detail.
 */
export interface AITranslationRequest {
  /** The model-written texts to translate, in order. Already length-limited by the use case. */
  texts: string[];
  /** Where the text came from, so the prompt can stay in the project's own domain. */
  kind: TranslationKind;
}

export interface AITranslationInterface {
  /** Translates each text into Amharic (Ethiopic/Ge'ez script). Returns exactly one string per input text, in the same order. */
  translateToAmharic(request: AITranslationRequest): Promise<string[]>;
}
