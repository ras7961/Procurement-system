import { MAX_TRANSLATION_RESULT_LENGTH } from "@/entities/AITranslation";
import { AIResponseValidationException } from "@/entities/exceptions";

/**
 * Provider-independent validation of the Amharic translation of AI text.
 *
 * A translation is only accepted when it has exactly one non-empty string per input, within the length cap, and it does NOT introduce a
 * decision that the English source did not already contain. The last rule lets ordinary procurement wording (an English "approval process")
 * be translated, while a translation that turns a description into "X is the winner / X is awarded / approve X" is discarded.
 */
const ENGLISH_VERDICT = /\b(award(?:ed|ing)?|winner|winning|approv(?:e|es|ed|al)|reject(?:ed|ion)?|rank(?:ed|ing)?)\b/i;
/** Strong Amharic phrases that assert a decision. Deliberately narrow, to avoid rejecting ordinary wording. */
const AMHARIC_VERDICT = /(አሸናፊ\s+(?:ነው|ሆኗል|ይሆናል)|ተሸልሟል|ሽልማት\s+አግኝቷል|ማጽደቅ|ውድቅ\s+ይደረግ|ደረጃ\s+(?:አንድ|1))/;

export function validateTranslation(sources: string[], translations: unknown): string[] {
  if (!Array.isArray(translations) || translations.length !== sources.length) throw new AIResponseValidationException({ details: { reason: "wrong number of translations" } });
  return translations.map((raw, index) => {
    if (typeof raw !== "string") throw new AIResponseValidationException({ details: { reason: "a translation is not text" } });
    const text = raw.trim();
    if (text === "" || text.length > MAX_TRANSLATION_RESULT_LENGTH) throw new AIResponseValidationException({ details: { reason: "a translation is empty or too long" } });
    if (AMHARIC_VERDICT.test(text) && !ENGLISH_VERDICT.test(sources[index] ?? "")) throw new AIResponseValidationException({ details: { reason: "a translation introduced a decision" } });
    return text;
  });
}
