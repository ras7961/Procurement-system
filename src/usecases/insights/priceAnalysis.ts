/**
 * Stage 18 — price intelligence. PURE functions: numbers in, insights out. Nothing here decides, scores or ranks bids.
 * Every insight says what KIND of statement it is:
 *   "fact"       a figure read straight from the records (budget, bid amount),
 *   "indicator"  a simple rule that suggests a closer look (far from the other bids, outside the historical range),
 *   "estimate"   a benchmark computed from earlier awards of the same category. Only used with enough history.
 */
export type InsightBasis = "fact" | "indicator" | "estimate";
export type InsightSeverity = "info" | "watch" | "attention";
export interface Insight { id: string; severity: InsightSeverity; basis: InsightBasis; title: string; explanation: string }
export interface PriceBid { bidId: string; amount: number }
export interface PriceInput { estimatedBudget: number; bids: PriceBid[]; /** award amount / budget of earlier awarded tenders of the same category */ historicalRatios: number[] }
export interface PerBidPrice { bidId: string; amount: number; ratioToBudget: number; deviationFromBidMedian: number | null }
export interface Benchmark { sampleSize: number; lowRatio: number; medianRatio: number; highRatio: number }
export interface PriceAnalysis { perBid: PerBidPrice[]; medianBid: number | null; benchmark: Benchmark | null; insights: Insight[] }

export const MIN_HISTORY = 3;
export const MIN_BIDS_FOR_SPREAD = 3;
export const SPREAD_LIMIT = 0.4;      // a bid more than 40% away from the median of all bids
export const RANGE_TOLERANCE = 0.2;   // 20% outside the historical award/budget range
export const LOW_VS_BUDGET = 0.5;     // a bid under half the budget

export const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function analysePrices(input: PriceInput): PriceAnalysis {
  const { estimatedBudget, bids } = input;
  const insights: Insight[] = [];
  const amounts = bids.map((b) => b.amount);
  const medianBid = amounts.length > 0 ? median(amounts) : null;
  const perBid: PerBidPrice[] = bids.map((b) => ({ bidId: b.bidId, amount: b.amount, ratioToBudget: r2(b.amount / estimatedBudget), deviationFromBidMedian: medianBid && bids.length >= MIN_BIDS_FOR_SPREAD ? r2((b.amount - medianBid) / medianBid) : null }));

  if (bids.length === 0) {
    insights.push({ id: "no-bids", severity: "info", basis: "fact", title: "No eligible bids", explanation: "There are no eligible bids to compare." });
    return { perBid, medianBid, benchmark: null, insights };
  }
  if (bids.length === 1) insights.push({ id: "single-bid", severity: "watch", basis: "fact", title: "Only one eligible bid", explanation: "With one bid there is no price competition. The price cannot be compared with other bids for this tender." });

  for (const p of perBid) {
    if (p.ratioToBudget > 1) insights.push({ id: `over-budget:${p.bidId}`, severity: "attention", basis: "fact", title: "Bid is above the estimated budget", explanation: `The bid is ${pct(p.ratioToBudget - 1)} above the tender's estimated budget. This is a fact from the records; the budget itself is only an estimate.` });
    else if (p.ratioToBudget < LOW_VS_BUDGET) insights.push({ id: `far-below-budget:${p.bidId}`, severity: "watch", basis: "indicator", title: "Bid is far below the estimated budget", explanation: `The bid is ${pct(1 - p.ratioToBudget)} below the estimated budget. A very low price can mean a misunderstanding of the scope or a plan to recover cost later. This is a prompt to check, not a finding.` });
    if (p.deviationFromBidMedian !== null && Math.abs(p.deviationFromBidMedian) > SPREAD_LIMIT) insights.push({ id: `spread:${p.bidId}`, severity: "watch", basis: "indicator", title: p.deviationFromBidMedian < 0 ? "Bid is much lower than the other bids" : "Bid is much higher than the other bids", explanation: `The amount is ${pct(Math.abs(p.deviationFromBidMedian))} ${p.deviationFromBidMedian < 0 ? "below" : "above"} the median of this tender's bids.` });
  }

  const seen = new Map<number, string[]>();
  for (const b of bids) seen.set(b.amount, [...(seen.get(b.amount) ?? []), b.bidId]);
  for (const [amount, ids] of seen) if (ids.length > 1) insights.push({ id: `identical:${amount}`, severity: "attention", basis: "indicator", title: "Identical bid amounts", explanation: `${ids.length} bids have exactly the same amount (${amount}). That is unusual and worth a closer look. It is not proof of anything.` });

  let benchmark: Benchmark | null = null;
  const history = input.historicalRatios.filter((r) => Number.isFinite(r) && r > 0);
  if (history.length >= MIN_HISTORY) {
    benchmark = { sampleSize: history.length, lowRatio: r2(Math.min(...history)), medianRatio: r2(median(history)), highRatio: r2(Math.max(...history)) };
    const lo = benchmark.lowRatio * (1 - RANGE_TOLERANCE), hi = benchmark.highRatio * (1 + RANGE_TOLERANCE);
    insights.push({ id: "benchmark", severity: "info", basis: "estimate", title: "Historical benchmark", explanation: `Earlier awards in this category (${history.length}) were ${pct(benchmark.lowRatio)} to ${pct(benchmark.highRatio)} of their budgets, median ${pct(benchmark.medianRatio)}. This is an estimate from past records, not a price rule.` });
    for (const p of perBid) {
      if (p.ratioToBudget < lo) insights.push({ id: `below-history:${p.bidId}`, severity: "watch", basis: "indicator", title: "Lower than past awards in this category", explanation: `At ${pct(p.ratioToBudget)} of budget, this bid is below the historical range (${pct(benchmark.lowRatio)} to ${pct(benchmark.highRatio)}).` });
      else if (p.ratioToBudget > hi) insights.push({ id: `above-history:${p.bidId}`, severity: "watch", basis: "indicator", title: "Higher than past awards in this category", explanation: `At ${pct(p.ratioToBudget)} of budget, this bid is above the historical range (${pct(benchmark.lowRatio)} to ${pct(benchmark.highRatio)}).` });
    }
  } else {
    insights.push({ id: "no-history", severity: "info", basis: "fact", title: "Not enough history for a benchmark", explanation: `A historical comparison needs at least ${MIN_HISTORY} earlier awards in the same category; ${history.length} found. No benchmark is shown and none is guessed.` });
  }
  return { perBid, medianBid, benchmark, insights };
}
