/**
 * Stage 18 — keyword evidence finder for the compliance matrix. PURE: text in, indicator out. It does not score, rank or decide anything.
 * For each tender requirement it looks for the requirement's own key words in the bid's proposal and readable attachments and quotes
 * the best matching sentences. A keyword hit is only an INDICATOR that the bid talks about the requirement: it does not prove it is met.
 */
export type EvidenceStatus = "Evidence found" | "Partial evidence" | "No evidence found" | "Not assessable";
export interface EvidenceSource { name: string; text: string }
export interface Evidence { source: string; excerpt: string }
export interface EvidenceIndicator { status: EvidenceStatus; coverage: number | null; evidence: Evidence[]; missingTerms: string[] }

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "have", "has", "are", "was", "were", "will", "shall", "must", "should", "can", "all", "any", "each", "per", "its", "their", "than", "into", "over", "under", "such", "not", "but", "also", "who", "which", "valid", "least", "minimum", "provide", "provided", "include", "including", "required", "requirement", "bidder", "supplier", "tender", "years", "year"]);
export const MAX_EXCERPT = 240;
export const MAX_EVIDENCE = 2;
export const FULL_COVERAGE = 0.75;
export const PARTIAL_COVERAGE = 0.4;

const stem = (w: string) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
/** The words of a requirement that carry its meaning: not stop words, at least 3 characters or containing a digit (e.g. "ISO", "27001"). */
export function keyTerms(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+(?:[-.][\p{L}\p{N}]+)*/gu) ?? [];
  return [...new Set(words.filter((w) => (w.length >= 3 || /\d/.test(w)) && !STOP.has(w)).map(stem))];
}
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 0);
const has = (haystack: string, term: string) => haystack.toLowerCase().split(/[^\p{L}\p{N}.-]+/u).some((w) => stem(w) === term || stem(w.replace(/[.-]+$/, "")) === term);

export function findEvidence(requirement: string, sources: readonly EvidenceSource[]): EvidenceIndicator {
  const terms = keyTerms(requirement);
  const readable = sources.filter((s) => s.text.trim() !== "");
  if (terms.length === 0 || readable.length === 0) return { status: "Not assessable", coverage: null, evidence: [], missingTerms: terms };
  const all = readable.map((s) => s.text).join("\n");
  const found = terms.filter((t) => has(all, t));
  const coverage = found.length / terms.length;
  const scored: Array<{ source: string; sentence: string; hits: number }> = [];
  for (const s of readable) for (const sentence of sentences(s.text)) {
    const hits = terms.filter((t) => has(sentence, t)).length;
    if (hits > 0) scored.push({ source: s.name, sentence, hits });
  }
  scored.sort((a, b) => b.hits - a.hits);
  const evidence = scored.slice(0, MAX_EVIDENCE).map((x) => ({ source: x.source, excerpt: x.sentence.length > MAX_EXCERPT ? `${x.sentence.slice(0, MAX_EXCERPT - 1)}…` : x.sentence }));
  const status: EvidenceStatus = coverage >= FULL_COVERAGE ? "Evidence found" : coverage >= PARTIAL_COVERAGE ? "Partial evidence" : "No evidence found";
  return { status, coverage: Math.round(coverage * 100) / 100, evidence: status === "No evidence found" ? [] : evidence, missingTerms: terms.filter((t) => !found.includes(t)) };
}
