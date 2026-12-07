import { describe, expect, it } from "vitest";
import { findEvidence, keyTerms } from "@/usecases/compliance/complianceMatching";
import { ComplianceMatrixUseCase } from "@/usecases/compliance/ComplianceMatrixUseCase";
import { BidNotFoundException, UnauthorizedAccessException } from "@/entities/exceptions";
import { InMemoryComplianceReviewRepository } from "../support/InMemoryComplianceReviewRepository";
import { makeTender } from "../support/fixtures";

describe("keyword evidence", () => {
  it("keeps meaningful terms (including numbers) and drops filler", () => {
    expect(keyTerms("Valid ISO 27001 certificate for the company")).toEqual(expect.arrayContaining(["iso", "27001", "certificate", "company"]));
    expect(keyTerms("must be the")).toEqual([]);
  });
  it("finds evidence, reports partial coverage, and says nothing was found rather than inventing it", () => {
    const sources = [{ name: "Technical proposal", text: "We hold a valid trade licence issued in 2021. Our team delivered similar supply contracts for five years." }];
    const full = findEvidence("Valid trade licence", sources);
    expect(full.status).toBe("Evidence found");
    expect(full.evidence[0]?.excerpt).toMatch(/trade licence/);
    const partial = findEvidence("Trade licence and ISO 9001 certificate", sources);
    expect(partial.status).toBe("Partial evidence");
    expect(partial.missingTerms).toEqual(expect.arrayContaining(["iso", "9001"]));
    const none = findEvidence("Hospital accreditation by the ministry", sources);
    expect(none.status).toBe("No evidence found");
    expect(none.evidence).toEqual([]);
  });
  it("is Not assessable without readable text or without key terms (no guess)", () => {
    expect(findEvidence("Trade licence", [{ name: "x", text: "   " }]).status).toBe("Not assessable");
    expect(findEvidence("must be the", [{ name: "x", text: "anything" }]).status).toBe("Not assessable");
  });
  it("quotes at most two bounded excerpts", () => {
    const long = `${"licence ".repeat(100)}. licence again. licence third.`;
    const r = findEvidence("licence", [{ name: "x", text: long }]);
    expect(r.evidence.length).toBeLessThanOrEqual(2);
    expect(r.evidence.every((e) => e.excerpt.length <= 240)).toBe(true);
  });
});

describe("ComplianceMatrixUseCase", () => {
  const tender = makeTender({ requirements: ["Valid trade licence", "ISO 27001 certificate"], evaluationCriteria: ["Price"] });
  const bid = { bidId: "b1", tenderId: tender.tenderId, supplierId: "s1", status: "Under Evaluation", technicalProposal: "We hold a valid trade licence.", financialProposal: 10, complianceStatus: "Pending" } as never;
  const build = (role: string, getBid: () => Promise<unknown> = async () => bid) => {
    const reviews = new InMemoryComplianceReviewRepository();
    const uc = new ComplianceMatrixUseCase(
      { execute: async () => ({ user: { userId: "u1", roleName: role } }) } as never, getBid as never,
      { findById: async () => tender } as never, reviews,
      async () => [{ name: "licence.pdf", text: "Trade licence No. 123." }, { name: "scan.png", text: null }],
      async () => ({ analyses: [{ analysisType: "Compliance Check", bidId: "b1", status: "Completed", analysisId: "a1", analysisDate: new Date(), summary: "ok", findings: [{ statement: "Licence present" }] }, { analysisType: "Compliance Check", bidId: "other", status: "Completed", analysisId: "a2", analysisDate: new Date(), summary: "x", findings: [] }] }),
      () => new Date("2030-01-01"),
    );
    return { uc, reviews };
  };
  it("uses exactly the tender's requirements and criteria, lists unread files and the bid's own AI check", async () => {
    const m = await build("Procurement Broker").uc.getMatrix({ actingUserId: "u1", bidId: "b1" });
    expect(m.rows.map((r) => [r.kind, r.text])).toEqual([["requirement", "Valid trade licence"], ["requirement", "ISO 27001 certificate"], ["criterion", "Price"]]);
    expect(m.rows[0]?.indicator.status).toBe("Evidence found");
    expect(m.rows[1]?.indicator.status).toBe("No evidence found");
    expect(m.filesRead).toEqual(["licence.pdf"]);
    expect(m.filesNotRead).toEqual(["scan.png"]);
    expect(m.aiObservations?.analysisId).toBe("a1");
    expect(JSON.stringify(m)).not.toMatch(/financialProposal/);
  });
  it("lets only a committee member record a review, replaces it on repeat, and rejects rows that do not exist", async () => {
    const { uc } = build("Evaluation Committee");
    await uc.reviewRow({ actingUserId: "u1", bidId: "b1", kind: "requirement", index: 1, decision: "Not met", note: "No certificate attached" });
    await uc.reviewRow({ actingUserId: "u1", bidId: "b1", kind: "requirement", index: 1, decision: "Needs clarification" });
    const m = await uc.getMatrix({ actingUserId: "u1", bidId: "b1" });
    expect(m.rows[1]?.review).toMatchObject({ decision: "Needs clarification", reviewedBy: "u1" });
    await expect(uc.reviewRow({ actingUserId: "u1", bidId: "b1", kind: "requirement", index: 9, decision: "Not met" })).rejects.toBeInstanceOf(BidNotFoundException);
    await expect(uc.reviewRow({ actingUserId: "u1", bidId: "b1", kind: "requirement", index: 0, decision: "Approved" })).rejects.toThrow(/decision must be one of/);
    for (const role of ["Administrator", "Procurement Broker"]) await expect(build(role).uc.reviewRow({ actingUserId: "u1", bidId: "b1", kind: "requirement", index: 0, decision: "Not met" })).rejects.toBeInstanceOf(UnauthorizedAccessException);
  });
  it("shows nothing when the bid itself is not readable (scope and sealing come from getBid)", async () => {
    const { uc } = build("Procurement Broker", async () => { throw new BidNotFoundException(); });
    await expect(uc.getMatrix({ actingUserId: "u1", bidId: "b1" })).rejects.toBeInstanceOf(BidNotFoundException);
  });
  it("still works when the AI side fails", async () => {
    const reviews = new InMemoryComplianceReviewRepository();
    const uc = new ComplianceMatrixUseCase({ execute: async () => ({ user: { userId: "u", roleName: "Administrator" } }) } as never, (async () => bid) as never, { findById: async () => tender } as never, reviews, async () => [], async () => { throw new Error("down"); });
    expect((await uc.getMatrix({ actingUserId: "u", bidId: "b1" })).aiObservations).toBeNull();
  });
});
