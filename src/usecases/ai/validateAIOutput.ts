import { FINDING_SEVERITIES, MAX_RECOMMENDATION_LENGTH, MAX_STATEMENT_LENGTH, MAX_SUMMARY_LENGTH, RISK_LEVELS, type CompleteAnalysisInput, type Finding } from "@/entities/AIAnalysis";
import { AIResponseValidationException } from "@/entities/exceptions";
import type { AIAnalysisOutput, AISource } from "@/interfaces/services/AIServiceInterface";

/**
 * Provider-independent validation of what a model returned, applied to every AIServiceInterface implementation.
 * An observation survives only if it is well formed AND every source it cites is a real reference from the input AND any quotation
 * it gives really occurs in that source (case- and whitespace-insensitive). Everything else is dropped and counted in
 * `discardedFindings`, so unsupported or invented claims never reach a reviewer as if they were evidence.
 */
export const MAX_OBSERVATIONS = 40;
const MAX_CATEGORY_LENGTH = 60;
const MAX_SOURCES_PER_OBSERVATION = 5;
const MAX_QUOTE_LENGTH = 500;
/** A recommendation that reads like an award or approval is discarded: the AI can only point reviewers at things to examine. */
const DECISION_LIKE = /\b(awards?|awarded|approv(e|es|ed|al)|winner|winning)\b/i;

const normalise = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

export function validateAIOutput(output: AIAnalysisOutput, sources: AISource[]): Omit<CompleteAnalysisInput, "findings"> & { observations: Finding[] } {
  if (typeof output?.summary !== "string" || output.summary.trim() === "" || !Array.isArray(output.observations)) throw new AIResponseValidationException();
  const textByRef = new Map(sources.map((s) => [s.ref, normalise(s.text)]));

  let discarded = 0;
  const observations: Finding[] = [];
  for (const raw of output.observations) {
    const kept = keepObservation(raw, textByRef);
    if (kept === null || observations.length >= MAX_OBSERVATIONS) discarded += 1;
    else observations.push(kept);
  }

  let recommendation = typeof output.recommendation === "string" && output.recommendation.trim() !== "" ? output.recommendation.trim().slice(0, MAX_RECOMMENDATION_LENGTH) : null;
  if (recommendation !== null && DECISION_LIKE.test(recommendation)) {
    recommendation = null;
    discarded += 1;
  }
  const riskLevel = (RISK_LEVELS as readonly string[]).includes(output.riskLevel as string) ? output.riskLevel : null;
  const confidenceScore = typeof output.confidence === "number" && Number.isFinite(output.confidence) && output.confidence >= 0 && output.confidence <= 1 ? output.confidence : null;
  return {
    summary: output.summary.trim().slice(0, MAX_SUMMARY_LENGTH),
    observations,
    recommendation,
    riskLevel,
    confidenceScore,
    modelName: typeof output.modelName === "string" && output.modelName.trim() !== "" ? output.modelName.trim().slice(0, 100) : "unknown",
    discardedFindings: discarded,
  };
}

function keepObservation(raw: unknown, textByRef: Map<string, string>): Finding | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.category !== "string" || typeof o.statement !== "string" || !Array.isArray(o.sources)) return null;
  const category = o.category.trim();
  const statement = o.statement.trim();
  if (category === "" || category.length > MAX_CATEGORY_LENGTH || statement === "" || statement.length > MAX_STATEMENT_LENGTH) return null;
  if (!(FINDING_SEVERITIES as readonly string[]).includes(o.severity as string)) return null;
  if (o.sources.length === 0 || o.sources.length > MAX_SOURCES_PER_OBSERVATION) return null;

  const sources: Finding["sources"] = [];
  for (const s of o.sources) {
    const ref = (s as { ref?: unknown } | null)?.ref;
    const quote = (s as { quote?: unknown } | null)?.quote;
    if (typeof ref !== "string" || !textByRef.has(ref)) return null; // invented source
    if (quote !== null && quote !== undefined && typeof quote !== "string") return null;
    const text = typeof quote === "string" ? quote.trim() : "";
    if (text !== "" && (text.length > MAX_QUOTE_LENGTH || !textByRef.get(ref)!.includes(normalise(text)))) return null; // quotation not in the source
    sources.push({ ref, quote: text === "" ? null : text });
  }
  return { kind: "AIObservation", category, statement, severity: o.severity as Finding["severity"], sources };
}
