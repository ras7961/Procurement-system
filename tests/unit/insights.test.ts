import { describe, expect, it } from "vitest";
import { assessContractRisk, DAY } from "@/usecases/insights/delayRisk";
import { analysePrices, median } from "@/usecases/insights/priceAnalysis";

const ids = (a: { insights: Array<{ id: string }> }) => a.insights.map((i) => i.id);

describe("price analysis", () => {
  it("median", () => { expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 4])).toBe(2.5); });

  it("states facts and flags indicators without scoring; no benchmark without enough history", () => {
    const a = analysePrices({ estimatedBudget: 1000, bids: [{ bidId: "a", amount: 900 }, { bidId: "b", amount: 950 }, { bidId: "c", amount: 300 }, { bidId: "d", amount: 1200 }], historicalRatios: [0.9, 0.95] });
    expect(a.benchmark).toBeNull();
    expect(ids(a)).toEqual(expect.arrayContaining(["no-history", "far-below-budget:c", "spread:c", "over-budget:d"]));
    expect(a.insights.find((i) => i.id === "no-history")?.basis).toBe("fact");
    expect(a.insights.find((i) => i.id === "far-below-budget:c")?.basis).toBe("indicator");
    expect(a.insights.find((i) => i.id === "over-budget:d")?.basis).toBe("fact");
    expect(JSON.stringify(a)).not.toMatch(/rank|score|winner|best/i);
  });

  it("builds an ESTIMATE benchmark from 3+ earlier awards and compares bids to it", () => {
    const a = analysePrices({ estimatedBudget: 1000, bids: [{ bidId: "x", amount: 500 }, { bidId: "y", amount: 900 }, { bidId: "z", amount: 920 }], historicalRatios: [0.85, 0.9, 0.95, 0.92] });
    expect(a.benchmark).toMatchObject({ sampleSize: 4, lowRatio: 0.85, highRatio: 0.95 });
    expect(a.insights.find((i) => i.id === "benchmark")?.basis).toBe("estimate");
    expect(ids(a)).toContain("below-history:x");
    expect(ids(a)).not.toContain("below-history:y");
  });

  it("handles one bid, no bids and identical amounts", () => {
    expect(ids(analysePrices({ estimatedBudget: 100, bids: [], historicalRatios: [] }))).toEqual(["no-bids"]);
    expect(ids(analysePrices({ estimatedBudget: 100, bids: [{ bidId: "a", amount: 90 }], historicalRatios: [] }))).toContain("single-bid");
    expect(ids(analysePrices({ estimatedBudget: 100, bids: [{ bidId: "a", amount: 90 }, { bidId: "b", amount: 90 }], historicalRatios: [] }))).toContain("identical:90");
  });
});

describe("contract delay risk", () => {
  const now = new Date("2030-06-01T00:00:00Z");
  const at = (d: number) => new Date(now.getTime() + d * DAY);
  const none = { completedMilestones: 0, lateMilestones: 0, deliveryScores: [] };
  const m = (over: Partial<{ id: string; due: number; orig: number; status: string }> = {}) => ({ milestoneId: over.id ?? "m1", name: "Delivery", dueDate: at(over.due ?? 30), originalDueDate: at(over.orig ?? over.due ?? 30), status: over.status ?? "In Progress", completionDate: null });

  it("is High when a milestone is overdue and says why", () => {
    const r = assessContractRisk({ endDate: at(90), now, history: none, milestones: [m({ due: -5 })] });
    expect(r.level).toBe("High");
    expect(r.reasons[0]?.text).toMatch(/5 day\(s\) overdue/);
    expect(r.milestones[0]?.level).toBe("High");
  });
  it("is Medium for an unstarted milestone due this week, a rejected deliverable or a long extension", () => {
    expect(assessContractRisk({ endDate: at(90), now, history: none, milestones: [m({ due: 3, status: "Pending" })] }).level).toBe("Medium");
    expect(assessContractRisk({ endDate: at(90), now, history: none, milestones: [m({ status: "Rejected" })] }).level).toBe("Medium");
    expect(assessContractRisk({ endDate: at(90), now, history: none, milestones: [m({ due: 60, orig: 30 })] }).level).toBe("Medium");
    expect(assessContractRisk({ endDate: at(90), now, history: none, milestones: [m({ due: 40, orig: 30 })] }).level).toBe("Low");
  });
  it("uses supplier history only when there is enough of it, and says when it does not", () => {
    const base = { endDate: at(90), now, milestones: [m()] };
    const thin = assessContractRisk({ ...base, history: { completedMilestones: 1, lateMilestones: 1, deliveryScores: [] } });
    expect(thin.level).toBe("Low");
    expect(thin.reasons.some((x) => x.level === "Info" && /limited/.test(x.text))).toBe(true);
    const late = assessContractRisk({ ...base, history: { completedMilestones: 5, lateMilestones: 3, deliveryScores: [40, 50] } });
    expect(late.level).toBe("Medium");
    expect(late.reasons.map((x) => x.text).join(" ")).toMatch(/3 of 5 earlier milestones/);
    expect(late.reasons.map((x) => x.text).join(" ")).toMatch(/average delivery score/);
  });
  it("flags an ended contract with open milestones, and refuses to guess with no milestones", () => {
    expect(assessContractRisk({ endDate: at(-2), now, history: none, milestones: [m()] }).level).toBe("High");
    const empty = assessContractRisk({ endDate: at(90), now, history: none, milestones: [] });
    expect(empty.level).toBe("Insufficient data");
  });
  it("a completed milestone causes no risk", () => {
    const r = assessContractRisk({ endDate: at(90), now, history: none, milestones: [{ ...m({ due: -10 }), status: "Completed" }] });
    expect(r.level).toBe("Low");
    expect(r.reasons.some((x) => /No delay indicators/.test(x.text))).toBe(true);
  });
});
