import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { amendmentChanges, amendmentProblems, canCompletePerformance, EMPTY_AMENDMENT, EMPTY_PERFORMANCE, performanceBody, performanceForm, performanceProblems, type PerformanceDto } from "@/presentation/contracts/contractView";
import { readReevaluations } from "@/presentation/awards/ReevaluationPanel";
import { canManage, createUserProblems, NEXT_STATUSES } from "@/presentation/users/userView";
import { UserManagementPage } from "@/presentation/users/UserScreens";

const rec = (o: Partial<PerformanceDto> = {}): PerformanceDto => ({ performanceId: "p1", contractId: "c1", supplierId: "s1", deliveryScore: 80, qualityScore: 70, complianceScore: 90, communicationScore: 60, overallScore: null, comments: "", evidenceReferences: [], evaluationDate: null, status: "Draft", ...o });

describe("amendment form helpers", () => {
  it("requires reason, date and at least one change", () => {
    const p = amendmentProblems(EMPTY_AMENDMENT);
    expect(p.reason).toBeDefined(); expect(p.effectiveDate).toBeDefined(); expect(p.changes).toBeDefined();
  });
  it("accepts a single change and builds only the changed fields", () => {
    const f = { ...EMPTY_AMENDMENT, reason: "Scope", effectiveDate: "2026-03-01", contractAmount: "1200.5" };
    expect(amendmentProblems(f)).toEqual({});
    expect(amendmentChanges(f)).toEqual({ contractAmount: 1200.5 });
  });
  it("rejects a non-positive amount", () => {
    expect(amendmentProblems({ ...EMPTY_AMENDMENT, reason: "x", effectiveDate: "2026-03-01", contractAmount: "0" }).contractAmount).toBeDefined();
  });
});

describe("performance form helpers", () => {
  it("validates the 0–100 range and evidence count", () => {
    expect(performanceProblems({ ...EMPTY_PERFORMANCE, deliveryScore: "101" }).deliveryScore).toBeDefined();
    expect(performanceProblems({ ...EMPTY_PERFORMANCE, qualityScore: "-1" }).qualityScore).toBeDefined();
    expect(performanceProblems({ ...EMPTY_PERFORMANCE, evidence: Array.from({ length: 21 }, (_, i) => `e${i}`).join("\n") }).evidence).toBeDefined();
    expect(performanceProblems({ ...EMPTY_PERFORMANCE, deliveryScore: "0", qualityScore: "100" })).toEqual({});
  });
  it("sends only entered fields", () => {
    expect(performanceBody({ ...EMPTY_PERFORMANCE, deliveryScore: "75", comments: " ok ", evidence: "a\n\n b " })).toEqual({ deliveryScore: 75, comments: "ok", evidenceReferences: ["a", "b"] });
    expect(performanceBody(EMPTY_PERFORMANCE)).toEqual({});
  });
  it("round-trips a record into the form and gates completion on four scores", () => {
    expect(performanceForm(rec()).complianceScore).toBe("90");
    expect(canCompletePerformance(rec())).toBe(true);
    expect(canCompletePerformance(rec({ communicationScore: null }))).toBe(false);
    expect(canCompletePerformance(rec({ status: "Completed" }))).toBe(false);
  });
});

describe("reevaluation reader", () => {
  it("tolerates missing or malformed data", () => {
    expect(readReevaluations(null)).toEqual({ reevaluations: [], reports: [] });
    expect(readReevaluations({ reevaluations: "x" }).reevaluations).toEqual([]);
    expect(readReevaluations({ reevaluations: [{ round: 1 }], reports: [] }).reevaluations).toHaveLength(1);
  });
});

describe("user management view", () => {
  it("offers only legal status transitions and never for Administrator accounts", () => {
    expect(NEXT_STATUSES.Pending).toBeDefined();
    expect(canManage({ roleName: "Administrator" }, "me", "u")).toBe(false);
    expect(canManage({ roleName: "Supplier" }, "me", "me")).toBe(false);
    expect(canManage({ roleName: "Supplier" }, "me", "u")).toBe(true);
  });
  it("validates the create-account form", () => {
    expect(Object.keys(createUserProblems({ fullName: "", email: "bad", password: "short", roleName: "Supplier" })).length).toBeGreaterThan(0);
  });
  it("renders a loading state on the server without calling the API", () => {
    expect(renderToStaticMarkup(createElement(UserManagementPage))).toContain("User management");
  });
});
