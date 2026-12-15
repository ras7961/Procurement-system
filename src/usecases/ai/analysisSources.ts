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
/**
 * The most deterministic facts a single analysis may add. It is deliberately low: the entity allows 60 findings in total and the model may add
 * up to MAX_OBSERVATIONS (35) observations, so keeping facts at 25 guarantees a completed analysis never rejects a valid model reply for being
 * "too many findings".
 */
export const MAX_EXTRACTED_FACTS = 25;
/** A reviewer is pointed at the first few criteria only, so the checklist stays short and useful. */
export const MAX_CRITERIA_CHECKED = 5;
export const MAX_CRITERION_FLAGS_PER_BID = 2;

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
 * Facts computed directly from structured data: amounts, counts, lengths, price statistics and simple rule checks. Not model output, so they are
 * labelled ExtractedFact. Rule checks use severity Low/Medium so reviewers notice them, but they are prompts to look, not verdicts.
 *
 * Ordering is deliberate. Comparison facts come first, then facts are added round-robin (one per bid per pass) so every bid is represented before
 * any bid gets a second fact, and the total is capped at MAX_EXTRACTED_FACTS.
 */
export function extractFacts(tender: Tender, labelled: LabelledBid[]): Finding[] {
  const selected: Finding[] = [];
  const add = (finding: Finding) => { if (selected.length < MAX_EXTRACTED_FACTS) selected.push(finding); };
  if (labelled.length > 1) for (const finding of comparisonFacts(tender, labelled)) add(finding);
  const perBid = labelled.map(({ label, bid }) => bidFacts(tender, bid, label));
  const passes = Math.max(0, ...perBid.map((facts) => facts.length));
  for (let pass = 0; pass < passes && selected.length < MAX_EXTRACTED_FACTS; pass++) {
    for (const facts of perBid) {
      const finding = facts[pass];
      if (finding === undefined) continue;
      add(finding);
      if (selected.length >= MAX_EXTRACTED_FACTS) break;
    }
  }
  return selected;
}

function comparisonFacts(tender: Tender, labelled: LabelledBid[]): Finding[] {
  const ordered = [...labelled].sort((a, b) => a.bid.financialProposal - b.bid.financialProposal);
  const refs = ordered.map(({ label }) => `${label}.financialProposal`);
  const amounts = ordered.map(({ bid }) => bid.financialProposal);
  const lowest = amounts[0]!;
  const highest = amounts[amounts.length - 1]!;
  const middle = Math.floor(amounts.length / 2);
  const median = amounts.length % 2 === 1 ? amounts[middle]! : (amounts[middle - 1]! + amounts[middle]!) / 2;
  const spread = median > 0 ? (((highest - lowest) / median) * 100).toFixed(1) : null;
  const above = amounts.filter((amount) => amount > tender.estimatedBudget).length;
  return [
    fact("Price comparison", `Financial offers from lowest to highest: ${ordered.map(({ label, bid }) => `${label} ${bid.financialProposal}`).join(", ")}.`, refs),
    fact("Price spread", `Financial offers range from ${numbers(lowest)} to ${numbers(highest)}; the median is ${numbers(median)}${spread === null ? "" : `, and the spread is ${spread}% of the median`}.`, refs),
    fact("Budget comparison", `${above} of ${amounts.length} financial ${above === 1 ? "offer is" : "offers are"} above the estimated budget of ${numbers(tender.estimatedBudget)}.`, [...refs, "TENDER.estimatedBudget"], above > 0 ? "Medium" : "Info"),
  ];
}

/** Facts for one bid, most important first. Optional checks keep a slot (undefined) so the round-robin stays aligned. */
function bidFacts(tender: Tender, bid: Bid, label: string): Array<Finding | undefined> {
  const amount = bid.financialProposal;
  const share = tender.estimatedBudget > 0 ? ((amount / tender.estimatedBudget) * 100).toFixed(1) : null;
  const documents = bid.supportingDocuments.length;
  const length = bid.technicalProposal.trim().length;
  return [
    fact("Financial offer", `${label} offers ${numbers(amount)}${share === null ? "" : `, which is ${share}% of the estimated budget of ${numbers(tender.estimatedBudget)}`}.`, [`${label}.financialProposal`, "TENDER.estimatedBudget"]),
    fact("Technical proposal", `${label}'s technical proposal is ${length} characters long.`, [`${label}.technicalProposal`]),
    fact("Supporting documents", `${label} lists ${documents} supporting document reference${documents === 1 ? "" : "s"}.`, [`${label}.supportingDocuments`]),
    amount > tender.estimatedBudget ? fact("Rule check", `${label}'s financial offer is above the tender's estimated budget.`, [`${label}.financialProposal`, "TENDER.estimatedBudget"], "Medium") : undefined,
    length < MIN_TECHNICAL_PROPOSAL_CHARS ? fact("Rule check", `${label}'s technical proposal is unusually short (under ${MIN_TECHNICAL_PROPOSAL_CHARS} characters).`, [`${label}.technicalProposal`], "Low") : undefined,
    documents === 0 ? fact("Rule check", `${label} has no supporting documents attached.`, [`${label}.supportingDocuments`], "Medium") : undefined,
    looksLikeInstruction(bid.technicalProposal) ? fact("Rule check", `${label}'s technical proposal contains text that looks like an instruction to an AI system. It was treated as ordinary content and not followed.`, [`${label}.technicalProposal`], "Medium") : undefined,
    fact("Review checklist", `Before relying on ${label}, a reviewer should confirm: the financial offer (${numbers(amount)}${share === null ? "" : `, ${share}% of the estimated budget`}); that the technical proposal responds to each evaluation criterion; and any attached file the AI could not read. This is a prompt to review, not a conclusion.`, [`${label}.financialProposal`, `${label}.technicalProposal`, `${label}.supportingDocuments`]),
    ...criterionFlags(tender, bid, label),
  ];
}

/** Heuristic: if none of a criterion's key terms appear in the proposal, ask a human to check it. Never a compliance verdict. */
function criterionFlags(tender: Tender, bid: Bid, label: string): Finding[] {
  const proposal = bid.technicalProposal.toLowerCase();
  const flags: Finding[] = [];
  const criteria = tender.evaluationCriteria.slice(0, MAX_CRITERIA_CHECKED);
  for (let index = 0; index < criteria.length && flags.length < MAX_CRITERION_FLAGS_PER_BID; index++) {
    const words = keywords(criteria[index]!);
    if (words.length === 0 || words.some((word) => proposal.includes(word))) continue;
    flags.push(fact("Review checklist", `${label}'s technical proposal does not mention key terms from evaluation criterion ${index + 1} (${words.slice(0, 4).join(", ")}); a reviewer should confirm that it addresses this criterion.`, [`${label}.technicalProposal`, `TENDER.evaluationCriteria[${index}]`], "Low"));
  }
  return flags;
}

const STOPWORDS = new Set(["with", "that", "this", "from", "must", "shall", "will", "have", "been", "their", "they", "which", "within", "able", "each", "other", "such", "more", "than", "into", "under", "also", "when", "where", "what", "your", "does", "were", "these", "those", "there", "then", "them", "should", "could", "would", "about", "after", "before", "using", "used", "including"]);
function keywords(text: string): string[] {
  const found = text.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? [];
  return [...new Set(found)].filter((word) => !STOPWORDS.has(word)).slice(0, 6);
}

/** Prices are shown as they are stored: no currency is assumed, and whole amounts keep no decimal tail. */
function numbers(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}
