import { describe, expect, it } from "vitest";
import { Contract } from "@/entities/Contract";
import { ContractAmendment } from "@/entities/ContractAmendment";
import { ContractMilestone } from "@/entities/ContractMilestone";
import { InvalidContractDataException, InvalidContractDateException, InvalidContractStatusException, InvalidPerformanceDataException, InvalidPerformanceStatusException } from "@/entities/exceptions";
import { SupplierPerformance } from "@/entities/SupplierPerformance";
import { catchError, TENDER_NOW } from "../support/fixtures";

const at = (d: number) => new Date(TENDER_NOW.getTime() + d * 86_400_000);
const base = { contractId: "c", tenderId: "t", supplierId: "s", awardId: "a", evaluationReportId: "r", bidId: "bid", brokerId: "b", createdBy: "u", now: at(0), contractTitle: "T", contractDescription: "D", contractAmount: 100, startDate: at(1), endDate: at(10), termsAndConditions: "X" };

describe("Contract origin (Stage 6D)", () => {
  it("requires every origin reference, at creation and when restored", () => {
    for (const field of ["awardId", "evaluationReportId", "bidId", "tenderId", "supplierId"] as const) {
      expect(catchError(() => Contract.create({ ...base, [field]: " " }))).toBeInstanceOf(InvalidContractDataException);
      expect(catchError(() => Contract.restore({ ...Contract.create(base).toProps(), [field]: undefined as never }))).toBeInstanceOf(InvalidContractDataException);
    }
  });
  it("is immutable through every lifecycle operation, and the creation history names the award", () => {
    const c = Contract.create(base);
    const origin = { awardId: "a", evaluationReportId: "r", bidId: "bid", tenderId: "t", supplierId: "s" };
    c.transition("activate", "u", at(2));
    c.applyAmendment({ contractAmount: 150 }, "u", at(3), "Scope");
    expect(c.toProps()).toMatchObject(origin);
    expect(c.toProps().history[0]).toMatchObject({ action: "created", note: "from approved award a" });
    expect(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(c), "awardId")?.set).toBeUndefined();
  });
});

describe("Contract", () => {
  it("validates terms and dates", () => {
    expect(catchError(() => Contract.create({ ...base, contractAmount: 0 }))).toBeInstanceOf(InvalidContractDataException);
    expect(catchError(() => Contract.create({ ...base, contractTitle: " " }))).toBeInstanceOf(InvalidContractDataException);
    expect(catchError(() => Contract.create({ ...base, endDate: at(1) }))).toBeInstanceOf(InvalidContractDateException);
  });
  it("amendments keep the original amount and record previous values in history", () => {
    const c = Contract.create(base);
    c.transition("activate", "u", at(2));
    const r = c.applyAmendment({ contractAmount: 150 }, "u", at(3), "Scope");
    expect(r).toMatchObject({ sequence: 1, changes: [{ field: "contractAmount", previousValue: 100, newValue: 150 }] });
    expect(c.toProps()).toMatchObject({ contractAmount: 150, originalContractAmount: 100, amendmentCount: 1 });
    expect(c.toProps().history.at(-1)?.changes).toEqual(r.changes);
  });
  it("only allows the documented transitions", () => {
    const c = Contract.create(base);
    expect(catchError(() => c.transition("complete", "u", at(2)))).toBeInstanceOf(InvalidContractStatusException);
    c.transition("activate", "u", at(2));
    c.transition("complete", "u", at(3));
    expect(catchError(() => c.transition("activate", "u", at(4)))).toBeInstanceOf(InvalidContractStatusException);
    expect(catchError(() => c.updateDraft({ contractTitle: "N" }, "u", at(4)))).toBeInstanceOf(InvalidContractStatusException);
  });
  it("does not expose internal state by reference", () => {
    const c = Contract.create(base);
    c.toProps().history.length = 0;
    expect(c.toProps().history).toHaveLength(1);
  });
});

describe("ContractAmendment", () => {
  it("rejects non-amendable fields and no-op changes", () => {
    const rec = (changes: Array<{ field: string; previousValue: string | number; newValue: string | number }>) => () => ContractAmendment.record({ amendmentId: "a", contractId: "c", sequence: 1, reason: "r", effectiveDate: at(1), changes: changes as never, recordedBy: "u", recordedAt: at(1) });
    expect(catchError(rec([{ field: "status", previousValue: "a", newValue: "b" }]))).toBeDefined();
    expect(catchError(rec([{ field: "contractAmount", previousValue: 1, newValue: 1 }]))).toBeDefined();
  });
});

describe("ContractMilestone", () => {
  it("is overdue only while not Completed and past due", () => {
    const m = ContractMilestone.create({ milestoneId: "m", contractId: "c", milestoneName: "N", description: "D", dueDate: at(5), paymentAmount: 1, createdBy: "u", now: at(0) });
    expect(m.isOverdue(at(4))).toBe(false);
    expect(m.isOverdue(at(6))).toBe(true);
  });
});

describe("SupplierPerformance", () => {
  const rec = () => SupplierPerformance.create({ performanceId: "p", supplierId: "s", contractId: "c", evaluatorId: "u", now: at(1) });
  it("computes the overall score as the plain mean only when completing, and then freezes", () => {
    const r = rec();
    expect(catchError(() => r.complete("u", at(2)))).toBeInstanceOf(InvalidPerformanceDataException);
    r.update({ deliveryScore: 100, qualityScore: 90, complianceScore: 80, communicationScore: 70, comments: "Evidence reviewed." }, "u", at(2));
    expect(r.overallScore).toBeNull();
    r.complete("u", at(3));
    expect(r.overallScore).toBe(85);
    expect(catchError(() => r.update({ deliveryScore: 1 }, "u", at(4)))).toBeInstanceOf(InvalidPerformanceStatusException);
    expect(r.toProps().statusHistory.map((h) => h.status)).toEqual(["In Progress", "Completed"]);
  });
  it("rejects out-of-range scores", () => {
    expect(catchError(() => rec().update({ qualityScore: -1 }, "u", at(2)))).toBeInstanceOf(InvalidPerformanceDataException);
  });
});
