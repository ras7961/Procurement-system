/**
 * English → Amharic translation of AI-generated decision-support text (assistant answers, analysis results).
 *
 * Translation is a PRESENTATION transform: English is the stored source of truth and is never replaced. Translation never adds a decision
 * (no score, rank, award or approval); the translated text is re-validated before it is shown, and the English original stays authoritative.
 */
export type TranslationKind = "assistant" | "analysis";

/** The longest single text a caller may ask to translate (the same cap as an assistant answer). */
export const MAX_TRANSLATION_TEXT_LENGTH = 3000;
/** The longest translated string accepted from the model (Amharic can be longer than the English source). */
export const MAX_TRANSLATION_RESULT_LENGTH = 8000;
/** How many texts one translation request may carry. The use case groups a whole analysis into batches of this size. */
export const MAX_TRANSLATION_BATCH_ITEMS = 8;
/** Total source characters one translation request may carry, so the Amharic reply fits the output budget. Large enough for one long summary. */
export const MAX_TRANSLATION_BATCH_CHARS = 3200;

export const TRANSLATION_NOTICE = "AI translation of AI-generated decision support. It is not a verified procurement decision and does not evaluate, score, approve or award anything. If the translation and the English original ever differ, the English original is authoritative.";

export interface AnalysisTranslation {
  analysisId: string;
  summary: string | null;
  recommendation: string | null;
  /** Statements of `aiObservations`, in the same order. An empty string means "not translated" (use the English original). */
  observations: string[];
  /** Answers of the stored follow-ups, keyed by followUpId. */
  followUps: Array<{ followUpId: string; answer: string }>;
  notice: string;
}

export interface AssistantTranslation {
  amharic: string;
  notice: string;
}
