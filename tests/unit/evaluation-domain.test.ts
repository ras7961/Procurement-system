import { describe, expect, it } from "vitest";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { Evaluation } from "@/entities/Evaluation";
import { computeEvaluationResults } from "@/entities/EvaluationResults";
import { EvaluationReport } from "@/entities/EvaluationReport";
import { EvaluationSetup, type EvaluationSetupInput } from "@/entities/EvaluationSetup";
import { EvaluationPreconditionException, InvalidCommitteeAssignmentException, InvalidEvaluationSetupException } from "@/entities/exceptions";
import { makeBid, TENDER_NOW } from "../support/fixtures";

const setupProps = (o: Partial<EvaluationSetupInput> = {}): EvaluationSetupInput => ({
  tenderId: "t-1", procurementType: "Goods", method: "LowestEvaluatedPrice", minimumTechnicalScore: 60, technicalWeight: null, financialWeight: null, updatedBy: "u", updatedAt: TENDER_NOW, ...o,
});
const consultancy = (o: Partial<EvaluationSetupInput> = {}) => setupProps({ procurementType: "Consultancy", method: "WeightedTechnicalFinancial", minimumTechnicalScore: null, technicalWeight: 70, financialWeight: 30, ...o });

describe("EvaluationSetup (approved methodology rules)", () => {
  it("accepts Goods and Works with a minimum technical score, and Consultancy with weights totalling 100", () => {
    expect(EvaluationSetup.restore(setupProps()).method).toBe("LowestEvaluatedPrice");
    expect(EvaluationSetup.restore(setupProps({ procurementType: "Works" })).method).toBe("LowestEvaluatedPrice");
    expect(EvaluationSetup.restore(consultancy()).technicalWeight).toBe(70);
    expect(EvaluationSetup.restore(consultancy({ technicalWeight: 80, financialWeight: 20, minimumTechnicalScore: 50 })).minimumTechnicalScore).toBe(50);
  });

  it.each([
    ["no universal 70/30 is assumed: weights must be given", consultancy({ technicalWeight: null, financialWeight: null })],
    ["weights not totalling 100", consultancy({ technicalWeight: 60, financialWeight: 30 })],
    ["weights totalling more than 100", consultancy({ technicalWeight: 80, financialWeight: 40 })],
    ["negative weight", consultancy({ technicalWeight: -10, financialWeight: 110 })],
    ["goods without a minimum technical score", setupProps({ minimumTechnicalScore: null })],
    ["goods with weights", setupProps({ technicalWeight: 70, financialWeight: 30 })],
    ["goods using the weighted method", setupProps({ method: "WeightedTechnicalFinancial" })],
    ["consultancy using lowest price", consultancy({ method: "LowestEvaluatedPrice" })],
    ["life-cycle costing (not supported)", setupProps({ method: "LifeCycleCosting" as never })],
    ["minimum score above 100", setupProps({ minimumTechnicalScore: 101 })],
    ["unknown procurement type", setupProps({ procurementType: "Services" as never })],
  ])("rejects %s", (_label, props) => {
    expect(() => EvaluationSetup.restore(props)).toThrow(InvalidEvaluationSetupException);
  });
});

describe("CommitteeAssignment", () => {
  const assign = () => CommitteeAssignment.assign({ assignmentId: "a-1", tenderId: "t-1", evaluatorId: "u-1", assignedBy: "admin", now: TENDER_NOW });

  it("starts Active and not counted until a no-conflict declaration is recorded", () => {
    const a = assign();
    expect(a.isCounted).toBe(false);
    a.declare(false, "", TENDER_NOW);
    expect(a.isCounted).toBe(true);
  });

  it("a conflict declaration needs details and disqualifies the member; a declaration is recorded once", () => {
    const a = assign();
    expect(() => a.declare(true, "  ", TENDER_NOW)).toThrow(InvalidCommitteeAssignmentException);
    a.declare(true, "Owns shares in a bidder", TENDER_NOW);
    expect(a.isCounted).toBe(false);
    expect(() => a.declare(false, "", TENDER_NOW)).toThrow(InvalidCommitteeAssignmentException);
  });

  it("removal keeps the record with who and when, and a removed member no longer counts", () => {
    const a = assign();
    a.declare(false, "", TENDER_NOW);
    a.remove("admin-2", TENDER_NOW);
    expect(a.toJSON()).toMatchObject({ status: "Removed", removedBy: "admin-2", assignedBy: "admin" });
    expect(a.isCounted).toBe(false);
    expect(() => a.remove("admin", TENDER_NOW)).toThrow(InvalidCommitteeAssignmentException);
    expect(() => a.declare(false, "", TENDER_NOW)).toThrow(InvalidCommitteeAssignmentException);
  });
});

describe("computeEvaluationResults", () => {
  const members = ["m1", "m2", "m3"];
  const evaluated = (bid: ReturnType<typeof makeBid>, scores: Array<{ tech: number; fin?: number; compliant?: boolean }>, methodology: "LowestEvaluatedPrice" | "WeightedTechnicalFinancial", weights = [70, 30]) =>
    scores.map((s, i) => {
      const e = Evaluation.create({ evaluationId: `${bid.bidId}-${i}`, bid, evaluatorId: members[i]!, methodology, now: TENDER_NOW });
      e.assessTechnicalProposal(s.tech);
      if (methodology === "WeightedTechnicalFinancial") {
        e.assessFinancialProposal(s.fin ?? 0);
        e.calculateTotalScore(weights[0]!, weights[1]!);
      }
      e.checkCompliance(s.compliant === false ? "NonCompliant" : "Compliant");
      e.complete();
      return e;
    });
  const bid = (id: string, price: number, minutes = 0) => makeBid({ bidId: id, tenderId: "t-1", supplierId: `s-${id}`, financialProposal: price, submissionDate: new Date(TENDER_NOW.getTime() + minutes * 60_000) });

  it("goods/works: qualifies by mean technical score, then ranks the LOWEST evaluated price first", () => {
    const [a, b, c] = [bid("a", 900), bid("b", 700), bid("c", 500)];
    const evals = [
      ...evaluated(a!, [{ tech: 80 }, { tech: 80 }, { tech: 80 }], "LowestEvaluatedPrice"),
      ...evaluated(b!, [{ tech: 70 }, { tech: 70 }, { tech: 70 }], "LowestEvaluatedPrice"),
      ...evaluated(c!, [{ tech: 50 }, { tech: 55 }, { tech: 50 }], "LowestEvaluatedPrice"), // cheapest but below the minimum of 60
    ];
    const rows = computeEvaluationResults({ setup: EvaluationSetup.restore(setupProps()), bids: [a!, b!, c!], evaluations: evals, memberIds: members });
    expect(rows.map((r) => [r.bidId, r.rank, r.qualified])).toEqual([["b", 1, true], ["a", 2, true], ["c", null, false]]);
  });

  it("a bid is non-compliant if any member says so, and is then never ranked", () => {
    const a = bid("a", 100);
    const evals = evaluated(a, [{ tech: 90 }, { tech: 90, compliant: false }, { tech: 90 }], "LowestEvaluatedPrice");
    const [row] = computeEvaluationResults({ setup: EvaluationSetup.restore(setupProps()), bids: [a], evaluations: evals, memberIds: members });
    expect(row).toMatchObject({ compliant: false, qualified: false, rank: null });
  });

  it("consultancy: ranks the HIGHEST weighted total first using the tender's own weights", () => {
    const [a, b] = [bid("a", 100), bid("b", 100)];
    const evals = [
      ...evaluated(a!, [{ tech: 90, fin: 50 }, { tech: 90, fin: 50 }, { tech: 90, fin: 50 }], "WeightedTechnicalFinancial", [80, 20]), // 82
      ...evaluated(b!, [{ tech: 70, fin: 100 }, { tech: 70, fin: 100 }, { tech: 70, fin: 100 }], "WeightedTechnicalFinancial", [80, 20]), // 76
    ];
    const rows = computeEvaluationResults({ setup: EvaluationSetup.restore(consultancy({ technicalWeight: 80, financialWeight: 20 })), bids: [a!, b!], evaluations: evals, memberIds: members });
    expect(rows.map((r) => [r.bidId, r.rank, r.meanTotalScore])).toEqual([["a", 1, 82], ["b", 2, 76]]);
  });

  it("withdrawn bids never appear; a bid missing a member's completed evaluation is not fully evaluated and not ranked; ties are flagged", () => {
    const [a, b, w, t1, t2] = [bid("a", 100), bid("b", 200), bid("w", 50), bid("t1", 300), bid("t2", 300)];
    w!.withdraw();
    const full = (x: typeof a) => evaluated(x!, [{ tech: 80 }, { tech: 80 }, { tech: 80 }], "LowestEvaluatedPrice");
    const partial = evaluated(b!, [{ tech: 80 }, { tech: 80 }], "LowestEvaluatedPrice");
    const rows = computeEvaluationResults({ setup: EvaluationSetup.restore(setupProps()), bids: [a!, b!, w!, t1!, t2!], evaluations: [...full(a), ...partial, ...full(t1), ...full(t2)], memberIds: members });
    expect(rows.find((r) => r.bidId === "w")).toBeUndefined();
    expect(rows.find((r) => r.bidId === "b")).toMatchObject({ fullyEvaluated: false, rank: null, qualified: null });
    expect(rows.filter((r) => r.tied).map((r) => r.bidId).sort()).toEqual(["t1", "t2"]);
    expect(rows.find((r) => r.bidId === "a")?.rank).toBe(1);
  });

  it("evaluations by users who are not counted members are ignored", () => {
    const a = bid("a", 100);
    const evals = evaluated(a, [{ tech: 80 }, { tech: 80 }, { tech: 80 }], "LowestEvaluatedPrice");
    const [row] = computeEvaluationResults({ setup: EvaluationSetup.restore(setupProps()), bids: [a], evaluations: evals, memberIds: ["m1", "m2", "someone-else"] });
    expect(row?.fullyEvaluated).toBe(false);
  });
});

describe("EvaluationReport", () => {
  it("requires a summary, trims it and stays in the Submitted state (no approval)", () => {
    const base = { reportId: "r", tenderId: "t", submittedBy: "u", submittedAt: TENDER_NOW, recommendedBidId: null, ranking: [] };
    expect(EvaluationReport.submit({ ...base, summary: "  ok  " }).toJSON()).toMatchObject({ summary: "ok", status: "Submitted" });
    expect(() => EvaluationReport.submit({ ...base, summary: "  " })).toThrow(EvaluationPreconditionException);
    expect(() => EvaluationReport.submit({ ...base, summary: "x".repeat(5001) })).toThrow(EvaluationPreconditionException);
  });
});
