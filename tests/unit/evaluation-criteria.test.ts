import { describe, expect, it } from "vitest";
import { Evaluation } from "@/entities/Evaluation";
import { criteriaProblems, technicalScoreFromCriteria, type EvaluationCriterion } from "@/entities/EvaluationSetup";
import { analyseBidCriteria } from "@/entities/CollectiveAnalysis";
import { DeliberationRecord } from "@/entities/DeliberationRecord";
import { InvalidDeliberationRecordException, InvalidEvaluationScoreException } from "@/entities/exceptions";
import { makeBid, TENDER_NOW } from "../support/fixtures";

const crit = (id: string, weight: number, maxScore = 10): EvaluationCriterion => ({ criterionId: id, name: `Criterion ${id}`, description: "", guidance: "", maxScore, weight });
const CRITERIA = [crit("a", 60), crit("b", 40)];
const newEvaluation = () => Evaluation.create({ evaluationId: "ev-1", bid: makeBid(), evaluatorId: "u-1", methodology: "WeightedTechnicalFinancial", now: TENDER_NOW });

describe("criteriaProblems", () => {
  it("accepts an empty list (original model) and weights totalling 100", () => {
    expect(criteriaProblems([])).toEqual([]);
    expect(criteriaProblems(CRITERIA)).toEqual([]);
  });
  it("rejects weights that do not total 100, duplicate names/ids, bad scores and too many criteria", () => {
    expect(criteriaProblems([crit("a", 50), crit("b", 40)]).join()).toMatch(/total 100/);
    expect(criteriaProblems([crit("a", 50), { ...crit("a", 50), name: "Other" }]).join()).toMatch(/duplicated/);
    expect(criteriaProblems([crit("a", 50), { ...crit("b", 50), name: "Criterion a" }]).join()).toMatch(/unique|duplicate/i);
    expect(criteriaProblems([{ ...crit("a", 100), maxScore: 0 }]).length).toBeGreaterThan(0);
    expect(criteriaProblems(Array.from({ length: 21 }, (_, i) => crit(`c${i}`, 100 / 21))).join()).toMatch(/at most 20/);
  });
});

describe("technicalScoreFromCriteria", () => {
  it("is the weighted sum on a 0-100 scale, and null until every criterion is scored", () => {
    expect(technicalScoreFromCriteria(CRITERIA, [{ criterionId: "a", score: 10 }])).toBeNull();
    expect(technicalScoreFromCriteria(CRITERIA, [{ criterionId: "a", score: 10 }, { criterionId: "b", score: 5 }])).toBe(80);
    expect(technicalScoreFromCriteria([crit("a", 100, 5)], [{ criterionId: "a", score: 5 }])).toBe(100);
    expect(technicalScoreFromCriteria([], [])).toBeNull();
  });
});

describe("Evaluation.scoreCriterion", () => {
  it("records criterion scores with comment and evidence, computing the technical score once all are scored", () => {
    const e = newEvaluation();
    e.scoreCriterion(CRITERIA, { criterionId: "a", score: 8, comment: "solid", evidenceReference: "Technical proposal p.4" });
    expect(e.technicalScore).toBeNull();
    expect(e.evaluationStatus).toBe("In Progress");
    e.scoreCriterion(CRITERIA, { criterionId: "b", score: 5 });
    expect(e.technicalScore).toBe(68);
    expect(e.criterionScores).toContainEqual({ criterionId: "a", score: 8, comment: "solid", evidenceReference: "Technical proposal p.4" });
  });
  it("re-scoring replaces the earlier score and keeps the comment when none is given", () => {
    const e = newEvaluation();
    e.scoreCriterion(CRITERIA, { criterionId: "a", score: 8, comment: "keep" });
    e.scoreCriterion(CRITERIA, { criterionId: "a", score: 9 });
    expect(e.criterionScores).toEqual([{ criterionId: "a", score: 9, comment: "keep", evidenceReference: "" }]);
  });
  it.each([-1, 11, Number.NaN, "5" as unknown as number])("rejects the score %s", (bad) => {
    expect(() => newEvaluation().scoreCriterion(CRITERIA, { criterionId: "a", score: bad })).toThrow(InvalidEvaluationScoreException);
  });
  it("rejects an unknown criterion and over-long text", () => {
    const e = newEvaluation();
    expect(() => e.scoreCriterion(CRITERIA, { criterionId: "zzz", score: 1 })).toThrow(InvalidEvaluationScoreException);
    expect(() => e.scoreCriterion(CRITERIA, { criterionId: "a", score: 1, comment: "x".repeat(1001) })).toThrow(InvalidEvaluationScoreException);
    expect(() => e.scoreCriterion(CRITERIA, { criterionId: "a", score: 1, evidenceReference: "x".repeat(301) })).toThrow(InvalidEvaluationScoreException);
  });
});

describe("analyseBidCriteria (collective stage)", () => {
  const done = (id: string, a: number, b: number) => {
    const e = Evaluation.create({ evaluationId: `ev-${id}`, bid: makeBid(), evaluatorId: id, methodology: "WeightedTechnicalFinancial", now: TENDER_NOW });
    e.scoreCriterion(CRITERIA, { criterionId: "a", score: a, comment: `c-${id}`, evidenceReference: "p.1" });
    e.scoreCriterion(CRITERIA, { criterionId: "b", score: b });
    return e;
  };
  it("gives mean, min, max, spread per criterion and flags only spreads above 30% of the maximum", () => {
    const rows = analyseBidCriteria(CRITERIA, [done("m1", 9, 5), done("m2", 4, 6), done("m3", 7, 5)]);
    expect(rows.map((r) => r.criterionId)).toEqual(["a", "b"]);
    expect(rows[0]).toMatchObject({ min: 4, max: 9, spread: 5, discrepancy: true, weight: 60 });
    expect(rows[0]!.mean).toBeCloseTo(20 / 3);
    expect(rows[0]!.scores.find((s) => s.evaluatorId === "m1")).toMatchObject({ comment: "c-m1", evidenceReference: "p.1" });
    expect(rows[1]).toMatchObject({ spread: 1, discrepancy: false }); // 1 <= 3
  });
  it("exactly 30% is not flagged; a single member cannot disagree with themselves", () => {
    expect(analyseBidCriteria(CRITERIA, [done("m1", 8, 5), done("m2", 5, 5)])[0]!.discrepancy).toBe(false);
    expect(analyseBidCriteria(CRITERIA, [done("m1", 8, 5)])[0]!.discrepancy).toBe(false);
  });
  it("without criteria it compares the single technical score on the 0-100 scale", () => {
    const withScore = (id: string, score: number) => {
      const e = newEvaluation();
      e.assessTechnicalProposal(score);
      return e;
    };
    const rows = analyseBidCriteria([], [withScore("m1", 90), withScore("m2", 40)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ criterionId: null, name: "Technical score", spread: 50, discrepancy: true });
  });
});

describe("DeliberationRecord", () => {
  const base = { recordId: "r1", tenderId: "t1", round: 1, kind: "Deliberation note" as const, note: "  We discussed it.  ", recordedBy: "m1", now: TENDER_NOW };
  it("trims the note and defaults the references to null", () => {
    const r = DeliberationRecord.record(base);
    expect(r.toJSON()).toMatchObject({ note: "We discussed it.", bidId: null, criterionId: null });
  });
  it("rejects a bad kind, an empty or over-long note, and a criterion without a bid", () => {
    expect(() => DeliberationRecord.record({ ...base, kind: "Vote" as never })).toThrow(InvalidDeliberationRecordException);
    expect(() => DeliberationRecord.record({ ...base, note: "  " })).toThrow(InvalidDeliberationRecordException);
    expect(() => DeliberationRecord.record({ ...base, note: "x".repeat(2001) })).toThrow(InvalidDeliberationRecordException);
    expect(() => DeliberationRecord.record({ ...base, criterionId: "a" })).toThrow(InvalidDeliberationRecordException);
  });
});
