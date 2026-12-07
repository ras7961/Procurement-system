import { describe, expect, it } from "vitest";
import { AWARD_STATUS_TRANSITIONS, Award } from "@/entities/Award";
import { AwardDecision } from "@/entities/AwardDecision";
import { TENDER_NOW, catchError } from "../support/fixtures";

const NOW = new Date(TENDER_NOW.getTime() + 1000);
const newAward = () => Award.create({ awardId: "a-1", tenderId: "t-1", evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1", createdBy: "system", now: TENDER_NOW });

describe("Award lifecycle", () => {
  it("allows PendingApproval -> Approved | Rejected | ReturnedForReevaluation and nothing else", () => {
    expect(AWARD_STATUS_TRANSITIONS).toEqual({ PendingApproval: ["Approved", "Rejected", "ReturnedForReevaluation"], Approved: [], Rejected: [], ReturnedForReevaluation: [] });
  });
  for (const d of ["Approved", "Rejected", "ReturnedForReevaluation"] as const) {
    it(`applies ${d} once: status, version and time change, references do not`, () => {
      const a = newAward();
      a.applyDecision(d, NOW);
      expect(a).toMatchObject({ status: d, version: 2, tenderId: "t-1", evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1", createdBy: "system" });
      expect(a.toProps().updatedAt).toEqual(NOW);
      for (const next of ["Approved", "Rejected", "ReturnedForReevaluation"] as const) expect(catchError(() => a.applyDecision(next, NOW))).toMatchObject({ code: "INVALID_AWARD_STATUS" });
      expect(a.status).toBe(d); // never overwritten
      expect(a.version).toBe(2);
    });
  }
  it("rejects an unknown decision, including the tender status Awarded and PendingApproval itself", () => {
    for (const bad of ["Awarded", "PendingApproval", "", undefined]) expect(catchError(() => newAward().applyDecision(bad as never, NOW))).toMatchObject({ code: "INVALID_AWARD_DATA" });
  });
});

describe("AwardDecision record", () => {
  const record = (over: Record<string, unknown> = {}) => {
    const before = newAward();
    const after = newAward();
    after.applyDecision("Approved", NOW);
    return AwardDecision.record({ decisionId: "d-1", awardBefore: before, decision: "Approved", decidedBy: "u-1", now: NOW, justification: "  Fine.  ", ...over } as never) && after;
  };
  it("copies the award references and the versions, trims the justification and serialises the time", () => {
    const d = AwardDecision.record({ decisionId: "d-1", awardBefore: newAward(), decision: "Rejected", decidedBy: "u-1", now: NOW, justification: "  Not valid.  " });
    expect(d.toJSON()).toEqual({
      decisionId: "d-1", awardId: "a-1", tenderId: "t-1", evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1", decision: "Rejected",
      decidedBy: "u-1", decidedAt: NOW.toISOString(), justification: "Not valid.", awardVersionBefore: 1, awardVersionAfter: 2,
    });
  });
  it("requires a justification, a decision-maker and a valid decision", () => {
    expect(record()).toBeDefined();
    for (const over of [{ justification: "" }, { justification: "   " }, { justification: "x".repeat(2001) }, { decidedBy: "" }, { decision: "Awarded" }, { now: new Date("x") }]) {
      expect(catchError(() => AwardDecision.record({ decisionId: "d-1", awardBefore: newAward(), decision: "Approved", decidedBy: "u-1", now: NOW, justification: "ok", ...over } as never))).toMatchObject({ code: "INVALID_AWARD_DECISION" });
    }
  });
  it("is immutable: it has no setters or mutating methods and toProps returns copies", () => {
    const d = AwardDecision.record({ decisionId: "d-1", awardBefore: newAward(), decision: "Approved", decidedBy: "u-1", now: NOW, justification: "ok" });
    const proto = Object.getOwnPropertyNames(AwardDecision.prototype);
    expect(proto.filter((n) => /^(set|update|change|edit|apply)/i.test(n))).toEqual([]);
    d.toProps().justification = "changed";
    expect(d.justification).toBe("ok");
  });
});
