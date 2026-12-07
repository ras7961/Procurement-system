import { describe, expect, it } from "vitest";
import { assignmentState, criteriaRowsBody, criteriaRowsProblem, criterionProblems, criterionScoresBody, deadlineText, filterAssignments, formFromScores, previewTechnicalScore, type CriterionDto, type MyAssignmentDto } from "@/presentation/committee/committeeView";

const NOW = new Date("2026-11-10T00:00:00Z");
const A = (over: Partial<MyAssignmentDto> & { tenderId: string }): MyAssignmentDto => ({ assignmentId: `a-${over.tenderId}`, evaluatorId: "m", status: "Active", assignedAt: NOW.toISOString(), evaluationDeadline: null, declaration: { hasConflict: false }, tender: { tenderId: over.tenderId, title: "T", status: "Closed", submissionDeadline: NOW.toISOString() }, ...over });
const C: CriterionDto[] = [
  { criterionId: "a", name: "A", description: "", guidance: "", maxScore: 10, weight: 60 },
  { criterionId: "b", name: "B", description: "", guidance: "", maxScore: 5, weight: 40 },
];

describe("assignment state and filters", () => {
  const rows = [A({ tenderId: "t1", declaration: null }), A({ tenderId: "t2" }), A({ tenderId: "t3", evaluationDeadline: "2026-11-01T00:00:00Z" }), A({ tenderId: "t4" })];
  const progress = { t2: { completed: 1, total: 3 }, t3: { completed: 0, total: 2 }, t4: { completed: 2, total: 2 } };
  it("classifies each assignment", () => {
    expect(rows.map((r) => assignmentState(r, progress[r.tenderId as keyof typeof progress] ?? null, NOW))).toEqual(["Declaration needed", "Evaluating", "Overdue", "Waiting for the others"]);
  });
  it("filters, and 'All' keeps everything", () => {
    expect(filterAssignments(rows, progress, "All", NOW)).toHaveLength(4);
    expect(filterAssignments(rows, progress, "Overdue", NOW).map((r) => r.tenderId)).toEqual(["t3"]);
    expect(filterAssignments(rows, progress, "Waiting for the others", NOW).map((r) => r.tenderId)).toEqual(["t4"]);
  });
  it("a finished member with a past deadline is not overdue", () => {
    expect(assignmentState(A({ tenderId: "x", evaluationDeadline: "2026-11-01T00:00:00Z" }), { completed: 2, total: 2 }, NOW)).toBe("Waiting for the others");
  });
  it("describes deadlines", () => {
    expect(deadlineText(null, NOW)).toBe("No deadline set");
    expect(deadlineText("2026-11-13T00:00:00Z", NOW)).toBe("2026-11-13 (3 days left)");
    expect(deadlineText("2026-11-01T00:00:00Z", NOW)).toContain("overdue");
  });
});

describe("criterion scoring form", () => {
  it("restores saved scores, validates ranges per criterion, and builds a partial draft body", () => {
    const form = formFromScores(C, [{ criterionId: "a", score: 8, comment: "ok", evidenceReference: "p.2" }]);
    expect(form.b).toEqual({ score: "", comment: "", evidenceReference: "" });
    expect(criterionProblems(C, form, false)).toEqual({});
    expect(criterionProblems(C, form, true)).toEqual({ b: "Enter a score." });
    expect(criterionProblems(C, { ...form, b: { ...form.b!, score: "6" } }, false).b).toMatch(/0 to 5/);
    expect(criterionProblems(C, { ...form, a: { ...form.a!, score: "abc" } }, false).a).toBeDefined();
    expect(criterionScoresBody(C, form)).toEqual([{ criterionId: "a", score: 8, comment: "ok", evidenceReference: "p.2" }]);
  });
  it("previews the technical score exactly as the server computes it", () => {
    const form = formFromScores(C, [{ criterionId: "a", score: 8, comment: "", evidenceReference: "" }]);
    expect(previewTechnicalScore(C, form)).toBeNull();
    form.b!.score = "5";
    expect(previewTechnicalScore(C, form)).toBe(88);
    expect(previewTechnicalScore([], {})).toBeNull();
  });
});

describe("broker criteria editor", () => {
  const row = (name: string, weight: string, maxScore = "10") => ({ name, weight, maxScore, guidance: "" });
  it("accepts no criteria, or weights totalling 100", () => {
    expect(criteriaRowsProblem([])).toBeNull();
    expect(criteriaRowsProblem([row("A", "60"), row("B", "40")])).toBeNull();
  });
  it("explains each problem", () => {
    expect(criteriaRowsProblem([row("A", "60"), row("B", "30")])).toMatch(/total 90/);
    expect(criteriaRowsProblem([row("", "100")])).toMatch(/name/);
    expect(criteriaRowsProblem([row("A", "50"), row("a", "50")])).toMatch(/twice/);
    expect(criteriaRowsProblem([row("A", "100", "0")])).toMatch(/maximum/);
    expect(criteriaRowsProblem([row("A", "")])).toMatch(/weight/);
    expect(criteriaRowsProblem(Array.from({ length: 21 }, (_, i) => row(`c${i}`, "5")))).toMatch(/20/);
  });
  it("builds the API body without client ids", () => {
    expect(criteriaRowsBody([{ name: " A ", weight: "100", maxScore: "10", guidance: " look " }])).toEqual([{ name: "A", maxScore: 10, weight: 100, guidance: "look" }]);
  });
});
