import { MAX_TRANSLATION_BATCH_CHARS, MAX_TRANSLATION_BATCH_ITEMS, TRANSLATION_NOTICE, type AnalysisTranslation } from "@/entities/AITranslation";
import type { AITranslationInterface } from "@/interfaces/services/AITranslationInterface";
import type { AIDecisionSupportUseCase } from "./AIDecisionSupportUseCase";
import { validateTranslation } from "./validateTranslation";

/**
 * English → Amharic translation of a stored analysis (summary, recommendation, AI observation statements and stored follow-up answers),
 * on demand. Reading the analysis through AIDecisionSupportUseCase.getAnalysis applies the SAME permission and visibility rules as the
 * analysis itself: a caller who may not read the analysis gets "not found".
 *
 * Nothing is stored: translation is a presentation transform, and the English original remains authoritative. Translation runs in batches so
 * each Amharic reply fits the model's output budget; a batch that still does not fit is refused (never silently truncated).
 */
export class TranslateAnalysisUseCase {
  constructor(private readonly analyses: AIDecisionSupportUseCase, private readonly translation: AITranslationInterface) {}

  async execute(input: { actingUserId: string; analysisId: string }): Promise<AnalysisTranslation> {
    const analysis = await this.analyses.getAnalysis(input); // scope + permission enforced there; a hidden analysis is "not found"

    const summary = analysis.summary;
    const recommendation = analysis.recommendation;
    const observations = analysis.aiObservations.map((observation) => observation.statement);
    const followUps = (analysis.followUps ?? []).map((followUp) => ({ followUpId: followUp.followUpId, answer: followUp.answer }));

    // The ordered list of non-empty texts to translate, each with a setter that writes the translation back where it belongs.
    const texts: string[] = [];
    const apply: Array<(value: string) => void> = [];
    const add = (text: string | null, set: (value: string) => void) => {
      if (text === null || text.trim() === "") return;
      texts.push(text);
      apply.push(set);
    };
    const translatedSummary = { value: summary };
    const translatedRecommendation = { value: recommendation };
    const translatedObservations = [...observations];
    const translatedFollowUps = followUps.map((followUp) => ({ ...followUp }));
    add(summary, (value) => { translatedSummary.value = value; });
    add(recommendation, (value) => { translatedRecommendation.value = value; });
    observations.forEach((statement, index) => add(statement, (value) => { translatedObservations[index] = value; }));
    followUps.forEach((followUp, index) => add(followUp.answer, (value) => { translatedFollowUps[index]!.answer = value; }));

    let cursor = 0;
    while (cursor < texts.length) {
      const batch: Array<{ text: string; set: (value: string) => void }> = [];
      let chars = 0;
      while (cursor < texts.length && batch.length < MAX_TRANSLATION_BATCH_ITEMS) {
        const text = texts[cursor]!;
        if (batch.length > 0 && chars + text.length > MAX_TRANSLATION_BATCH_CHARS) break;
        chars += text.length;
        batch.push({ text, set: apply[cursor]! });
        cursor += 1;
      }
      const translated = validateTranslation(batch.map((entry) => entry.text), await this.translation.translateToAmharic({ texts: batch.map((entry) => entry.text), kind: "analysis" }));
      translated.forEach((value, index) => batch[index]!.set(value));
    }

    return {
      analysisId: analysis.analysisId,
      summary: translatedSummary.value,
      recommendation: translatedRecommendation.value,
      observations: translatedObservations,
      followUps: translatedFollowUps,
      notice: TRANSLATION_NOTICE,
    };
  }
}
