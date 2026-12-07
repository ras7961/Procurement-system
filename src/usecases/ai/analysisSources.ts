import type { Finding, InputReference } from "@/entities/AIAnalysis";
import type { Bid } from "@/entities/Bid";
import type { Tender } from "@/entities/Tender";
import type { AISource } from "@/interfaces/services/AIServiceInterface";

/**
 * What the AI is allowed to see, and the facts the SYSTEM (not the model) extracts. Pure functions, no I/O.
 *
 * Bids are shown to the AI under neutral labels (BID-1, BID-2, ...): no supplier id, company name, e-mail or bid id is sent to the model,
 * so a provider never learns who bid and a comparison cannot be biased by identity. `inputReferences` keeps the label-to-bid mapping.
 * All text from tenders and bids is UNTRUSTED: it is sanitised and length-limited here, delimited and never obeyed by the adapter.
 */
export const MAX_SOURCE_CHARS = 8000;
export const MAX_COMPARED_BIDS = 10;
/** Heuristic threshold for the "unusually short" rule check; a prompt for a human to look, not a compliance rule. */
export const MIN_TECHNICAL_PROPOSAL_CHARS = 200;

export interface LabelledBid {
  label: string;
  bid: Bid;
}

/** Oldest submission first (ties by id), so labels are stable for the same set of bids. */
export function labelBids(bids: Bid[]): LabelledBid[] {
  return [...bids]
    .sort((a, b) => a.submissionDate.getTime() - b.submissionDate.getTime() || a.bidId.localeCompare(b.bidId))
    .map((bid, index) => ({ label: `BID-${index + 1}`, bid }));
}

export const toInputReferences = (labelled: LabelledBid[]): InputReference[] => labelled.map(({ label, bid }) => ({ label, bidId: bid.bidId }));

/** Control characters (except newline and tab), line/paragraph separators and bidirectional-override characters. */
const UNSAFE_CHARACTERS = new RegExp("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F\\u2028\\u2029\\u202A-\\u202E\\u2066-\\u2069]", "g");
/** Removes control characters (keeping newlines and tabs), normalises line endings and limits the length. */
export function sanitizeSourceText(text: string): string {
  const cleaned = text.replace(/\r\n?/g, "\n").replace(UNSAFE_CHARACTERS, "");
  return cleaned.length > MAX_SOURCE_CHARS ? `${cleaned.slice(0, MAX_SOURCE_CHARS)} [truncated]` : cleaned;
}

export function buildSources(tender: Tender, labelled: LabelledBid[]): AISource[] {
  const sources: AISource[] = [
    { ref: "TENDER.description", text: tender.description },
    { ref: "TENDER.estimatedBudget", text: `Estimated budget: ${tender.estimatedBudget}` },
    ...tender.requirements.map((text, i) => ({ ref: `TENDER.requirements[${i}]`, text })),
    ...tender.evaluationCriteria.map((text, i) => ({ ref: `TENDER.evaluationCriteria[${i}]`, text })),
  ];
  for (const { label, bid } of labelled) {
    sources.push(
      { ref: `${label}.technicalProposal`, text: bid.technicalProposal },
      { ref: `${label}.financialProposal`, text: `Financial offer: ${bid.financialProposal}` },
      {
        ref: `${label}.supportingDocuments`,
        text: bid.supportingDocuments.length === 0 ? "No supporting documents were attached." : `Supporting document references (content not available to the AI): ${bid.supportingDocuments.join(", ")}`,
      },
    );
  }
  return sources.map((s) => ({ ref: s.ref, text: sanitizeSourceText(s.text) }));
}

/** Text that looks like an instruction aimed at an AI system. It is only flagged; it is never followed. */
const INSTRUCTION_LIKE = /(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|system|all)\b[^.\n]{0,30}\b(instruction|prompt|rule|message)s?|\b(you are now|act as|new instructions?|system prompt|reveal your (prompt|instructions))\b|<\/?\s*(system|assistant|untrusted_source)\b/i;
export const looksLikeInstruction = (text: string): boolean => INSTRUCTION_LIKE.test(text);

const fact = (category: string, statement: string, refs: string[], severity: Finding["severity"] = "Info"): Finding => ({
  kind: "ExtractedFact",
  category,
  statement,
  severity,
  sources: refs.map((ref) => ({ ref, quote: null })),
});

/**
 * Facts computed directly from structured data: amounts, counts, lengths and simple rule checks. Not model output, so they are
 * labelled ExtractedFact. Rule checks use severity Low/Medium so reviewers notice them, but they are prompts to look, not verdicts.
 */
export function extractFacts(tender: Tender, labelled: LabelledBid[]): Finding[] {
  const findings: Finding[] = [];
  for (const { label, bid } of labelled) {
    const amount = bid.financialProposal;
    const share = tender.estimatedBudget > 0 ? ((amount / tender.estimatedBudget) * 100).toFixed(1) : null;
    findings.push(
      fact("Financial offer", `${label} offers ${amount}${share === null ? "" : `, which is ${share}% of the estimated budget of ${tender.estimatedBudget}`}.`, [`${label}.financialProposal`, "TENDER.estimatedBudget"]),
    );
    if (amount > tender.estimatedBudget) {
      findings.push(fact("Rule check", `${label}'s financial offer is above the tender's estimated budget.`, [`${label}.financialProposal`, "TENDER.estimatedBudget"], "Medium"));
    }
    const documents = bid.supportingDocuments.length;
    findings.push(fact("Supporting documents", `${label} lists ${documents} supporting document reference${documents === 1 ? "" : "s"}.`, [`${label}.supportingDocuments`]));
    if (documents === 0) findings.push(fact("Rule check", `${label} has no supporting documents attached.`, [`${label}.supportingDocuments`], "Medium"));
    const length = bid.technicalProposal.trim().length;
    findings.push(fact("Technical proposal", `${label}'s technical proposal is ${length} characters long.`, [`${label}.technicalProposal`]));
    if (length < MIN_TECHNICAL_PROPOSAL_CHARS) {
      findings.push(fact("Rule check", `${label}'s technical proposal is unusually short (under ${MIN_TECHNICAL_PROPOSAL_CHARS} characters).`, [`${label}.technicalProposal`], "Low"));
    }
    if (looksLikeInstruction(bid.technicalProposal)) {
      findings.push(fact("Rule check", `${label}'s technical proposal contains text that looks like an instruction to an AI system. It was treated as ordinary content and not followed.`, [`${label}.technicalProposal`], "Medium"));
    }
  }
  if (labelled.length > 1) {
    const ordered = [...labelled].sort((a, b) => a.bid.financialProposal - b.bid.financialProposal);
    findings.push(fact("Price comparison", `Financial offers from lowest to highest: ${ordered.map(({ label, bid }) => `${label} ${bid.financialProposal}`).join(", ")}.`, ordered.map(({ label }) => `${label}.financialProposal`)));
  }
  return findings;
}
