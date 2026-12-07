import { beforeEach, describe, expect, it } from "vitest";
import { Award } from "@/entities/Award";
import { AwardDecision } from "@/entities/AwardDecision";
import { MongoAwardDecisionRepository } from "@/repositories/MongoAwardDecisionRepository";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { toAwardDocument } from "@/repositories/awardDocumentMapper";
import { TENDER_NOW, catchAsyncError } from "../support/fixtures";
import { FakeMongoCollection, fakeDatabaseConnection } from "../support/fakeMongoCollection";

// FAKE MONGO ONLY. These tests run the repository's own code (ordering, conditional writes, compensation, error translation) against an
// in-memory stand-in. The "transaction" is a snapshot/rollback fake, so they prove the repository's LOGIC for both paths, not that a real
// MongoDB transaction or index behaves this way. The real-MongoDB suites are skipped when no mongod is available.

const NOW = new Date(TENDER_NOW.getTime() + 3_600_000);
interface Harness { awards: FakeMongoCollection; decisions: FakeMongoCollection; tenders: FakeMongoCollection; repo: MongoAwardDecisionRepository; awardRepo: MongoAwardRepository; award: Award }

async function harness(transactions: boolean): Promise<Harness> {
  const awards = new FakeMongoCollection();
  const decisions = new FakeMongoCollection();
  const tenders = new FakeMongoCollection();
  const connection = fakeDatabaseConnection({ awards, awardDecisions: decisions, tenders }, { transactions });
  const awardRepo = new MongoAwardRepository(connection);
  const repo = new MongoAwardDecisionRepository(connection);
  const award = await awardRepo.create(Award.create({ awardId: "a-1", tenderId: "t-1", evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1", createdBy: "system", now: TENDER_NOW }));
  await tenders.insertOne({ _id: "t-1", status: "Closed" });
  await repo.findByAwardId("a-1"); // creates the indexes
  return { awards, decisions, tenders, repo, awardRepo, award };
}
function prepare(h: Harness, decision: "Approved" | "Rejected" | "ReturnedForReevaluation" = "Approved") {
  const before = Award.restore(h.award.toProps());
  const record = AwardDecision.record({ decisionId: `d-${decision}`, awardBefore: before, decision, decidedBy: "official-1", now: NOW, justification: "Because." });
  const next = Award.restore(h.award.toProps());
  next.applyDecision(decision, NOW);
  return { award: next, expectedVersion: 1, decision: record, awardTender: decision === "Approved" };
}
const tenderStatus = (h: Harness) => h.tenders.documents.get("t-1")!.status;
const awardStatus = (h: Harness) => h.awards.documents.get("a-1")!.status;

describe.each([[true], [false]])("MongoAwardDecisionRepository (fake collections, transactions=%s)", (transactions) => {
  let h: Harness;
  beforeEach(async () => { h = await harness(transactions); });

  it("approves: award, decision and tender all change, and `atomic` is reported honestly", async () => {
    const out = await h.repo.record(prepare(h));
    expect(out).toMatchObject({ tenderAwarded: true, atomic: transactions });
    expect(awardStatus(h)).toBe("Approved");
    expect(h.awards.documents.get("a-1")).toMatchObject({ version: 2, evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1" });
    expect(tenderStatus(h)).toBe("Awarded");
    expect((await h.repo.findByAwardId("a-1")).map((d) => d.decision)).toEqual(["Approved"]);
    expect(h.decisions.documents.get("d-Approved")).toMatchObject({ decidedBy: "official-1", justification: "Because.", awardVersionBefore: 1, awardVersionAfter: 2 });
  });
  for (const decision of ["Rejected", "ReturnedForReevaluation"] as const) {
    it(`${decision}: the tender is never touched`, async () => {
      await h.repo.record(prepare(h, decision));
      expect(awardStatus(h)).toBe(decision);
      expect(tenderStatus(h)).toBe("Closed");
    });
  }
  it("refuses a stale version, an unknown award and a second decision without changing anything", async () => {
    h.awards.documents.set("a-1", { ...h.awards.documents.get("a-1")!, version: 5 });
    expect(await catchAsyncError(() => h.repo.record(prepare(h)))).toMatchObject({ code: "AWARD_MODIFIED" });
    h.awards.documents.set("a-1", { ...h.awards.documents.get("a-1")!, version: 1 });
    expect(h.decisions.documents.size).toBe(0);
    expect(tenderStatus(h)).toBe("Closed");
    const ghost = Award.create({ awardId: "ghost", tenderId: "t-1", evaluationReportId: "r-9", recommendedBidId: "b-1", selectedSupplierId: "s-1", createdBy: "system", now: TENDER_NOW });
    const ghostDecision = AwardDecision.record({ decisionId: "d-ghost", awardBefore: Award.restore(ghost.toProps()), decision: "Rejected", decidedBy: "official-1", now: NOW, justification: "x" });
    ghost.applyDecision("Rejected", NOW);
    expect(await catchAsyncError(() => h.repo.record({ award: ghost, expectedVersion: 1, decision: ghostDecision, awardTender: false }))).toMatchObject({ code: "AWARD_NOT_FOUND" });
    expect(h.decisions.documents.has("d-ghost")).toBe(false);
    await h.repo.record(prepare(h, "Rejected"));
    // Transactional mode meets the unique decision index first; the fallback meets the award state first. Both refuse.
    expect(await catchAsyncError(() => h.repo.record(prepare(h, "Approved")))).toMatchObject({ code: expect.stringMatching(/^(AWARD_MODIFIED|DUPLICATE_AWARD_DECISION)$/) });
    expect(h.decisions.documents.size).toBe(1);
    expect(awardStatus(h)).toBe("Rejected");
    expect(tenderStatus(h)).toBe("Closed");
  });
  // Not run for the fake transaction: its snapshot/rollback has no isolation, so interleaved "transactions" would not be meaningful.
  // (Real MongoDB resolves such a race with write conflicts: see the real-MongoDB suite.)
  it.runIf(!transactions)("lets only one of two simultaneous decisions win and never stores two decisions", async () => {
    const results = await Promise.allSettled([h.repo.record(prepare(h, "Approved")), h.repo.record(prepare(h, "Rejected"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(h.decisions.documents.size).toBe(1);
    expect(["Approved", "Rejected"]).toContain(awardStatus(h));
    expect(tenderStatus(h)).toBe(awardStatus(h) === "Approved" ? "Awarded" : "Closed");
  });
  it("changes nothing when the decision cannot be stored", async () => {
    h.decisions.failNextWrite = new Error("disk full");
    await expect(h.repo.record(prepare(h))).rejects.toBeDefined();
    expect(awardStatus(h)).toBe("PendingApproval");
    expect(tenderStatus(h)).toBe("Closed");
    expect(h.decisions.documents.size).toBe(0);
  });
});

describe("transactional mode (fake transaction)", () => {
  it("rolls EVERYTHING back when the tender is no longer Closed, so an approval is never half-recorded", async () => {
    const h = await harness(true);
    h.tenders.documents.set("t-1", { _id: "t-1", status: "Cancelled" });
    expect(await catchAsyncError(() => h.repo.record(prepare(h)))).toMatchObject({ code: "AWARD_INCONSISTENT" });
    expect(awardStatus(h)).toBe("PendingApproval");
    expect(h.decisions.documents.size).toBe(0);
    expect(tenderStatus(h)).toBe("Cancelled");
  });
  for (const [label, target] of [["the award update", "awards"], ["the tender update", "tenders"]] as const) {
    it(`rolls back the decision when ${label} fails`, async () => {
      const h = await harness(true);
      h[target].failNextWrite = new Error("unavailable");
      await expect(h.repo.record(prepare(h))).rejects.toBeDefined();
      expect(awardStatus(h)).toBe("PendingApproval");
      expect(h.decisions.documents.size).toBe(0);
      expect(tenderStatus(h)).toBe("Closed");
    });
  }
});

describe("non-transactional fallback: decision-first, recoverable (NOT atomic)", () => {
  /** The invariant that makes interruptions safe: a decided award always has its decision record; the tender is Awarded only after both. */
  const invariant = (h: Harness) => {
    if (awardStatus(h) !== "PendingApproval") expect(h.decisions.documents.size).toBe(1);
    if (tenderStatus(h) === "Awarded") {
      expect(awardStatus(h)).toBe("Approved");
      expect(h.decisions.documents.size).toBe(1);
    }
  };

  it("an interruption right after the decision is stored (before the award update) leaves a recoverable decision, never a decided award without one", async () => {
    const h = await harness(false);
    h.awards.failNextWrite = new Error("process died");
    expect(await catchAsyncError(() => h.repo.record(prepare(h)))).toMatchObject({ code: "AWARD_APPROVAL_INCOMPLETE" });
    expect(h.decisions.documents.size).toBe(1);
    expect(awardStatus(h)).toBe("PendingApproval");
    expect(tenderStatus(h)).toBe("Closed");
    invariant(h);
    expect(await h.repo.reconcile("a-1")).toEqual({ awardId: "a-1", repaired: ["award", "tender"], consistent: true });
    expect(awardStatus(h)).toBe("Approved");
    expect(h.awards.documents.get("a-1")).toMatchObject({ version: 2 });
    expect(tenderStatus(h)).toBe("Awarded");
    invariant(h);
    expect(await h.repo.reconcile("a-1")).toEqual({ awardId: "a-1", repaired: [], consistent: true }); // idempotent
  });
  it("an interruption after the award update (before the tender update) is completed by reconcile", async () => {
    const h = await harness(false);
    h.tenders.failNextWrite = new Error("process died");
    expect(await catchAsyncError(() => h.repo.record(prepare(h)))).toMatchObject({ code: "AWARD_APPROVAL_INCOMPLETE" });
    expect(awardStatus(h)).toBe("Approved");
    expect(tenderStatus(h)).toBe("Closed");
    invariant(h);
    expect(await h.repo.reconcile("a-1")).toMatchObject({ repaired: ["tender"], consistent: true });
    expect(tenderStatus(h)).toBe("Awarded");
  });
  it("an interrupted rejection is completed without ever touching the tender", async () => {
    const h = await harness(false);
    h.awards.failNextWrite = new Error("process died");
    await expect(h.repo.record(prepare(h, "Rejected"))).rejects.toBeDefined();
    expect(await h.repo.reconcile("a-1")).toEqual({ awardId: "a-1", repaired: ["award"], consistent: true });
    expect(awardStatus(h)).toBe("Rejected");
    expect(tenderStatus(h)).toBe("Closed");
  });
  it("a second decider who collides with an interrupted decision finishes it, and is told it is a duplicate; the FIRST decision stands", async () => {
    const h = await harness(false);
    h.awards.failNextWrite = new Error("process died");
    await expect(h.repo.record(prepare(h, "Approved"))).rejects.toBeDefined();
    expect(await catchAsyncError(() => h.repo.record(prepare(h, "Rejected")))).toMatchObject({ code: "DUPLICATE_AWARD_DECISION" });
    expect(awardStatus(h)).toBe("Approved");
    expect(tenderStatus(h)).toBe("Awarded");
    expect(h.decisions.documents.size).toBe(1);
    expect([...h.decisions.documents.values()][0]).toMatchObject({ decision: "Approved" });
  });
  it("two reconcilers at once do not double-apply anything", async () => {
    const h = await harness(false);
    h.awards.failNextWrite = new Error("process died");
    await expect(h.repo.record(prepare(h))).rejects.toBeDefined();
    const [a, b] = await Promise.all([h.repo.reconcile("a-1"), h.repo.reconcile("a-1")]);
    expect(a.consistent && b.consistent).toBe(true);
    expect(h.awards.documents.get("a-1")).toMatchObject({ status: "Approved", version: 2 });
    expect(tenderStatus(h)).toBe("Awarded");
  });
  it("never awards a tender that is no longer Closed, and says so", async () => {
    const h = await harness(false);
    h.awards.failNextWrite = new Error("process died");
    await expect(h.repo.record(prepare(h))).rejects.toBeDefined();
    h.tenders.documents.set("t-1", { _id: "t-1", status: "Cancelled" });
    expect(await h.repo.reconcile("a-1")).toMatchObject({ consistent: false, issue: expect.stringContaining("no longer Closed") });
    expect(tenderStatus(h)).toBe("Cancelled");
  });
  it("never repairs from nothing: a forged Approved award without a decision record, or a mismatching award, is reported and the tender stays Closed", async () => {
    const h = await harness(false);
    h.awards.documents.set("a-1", { ...h.awards.documents.get("a-1")!, status: "Approved" });
    expect(await h.repo.reconcile("a-1")).toMatchObject({ consistent: false, issue: expect.stringContaining("no decision record") });
    expect(tenderStatus(h)).toBe("Closed");
    const g = await harness(false);
    await g.decisions.insertOne({ ...toDoc(prepare(g)), awardVersionBefore: 9, awardVersionAfter: 10 });
    expect(await g.repo.reconcile("a-1")).toMatchObject({ consistent: false });
    expect(awardStatus(g)).toBe("PendingApproval");
    expect(tenderStatus(g)).toBe("Closed");
    expect(await catchAsyncError(() => g.repo.reconcile("nope"))).toMatchObject({ code: "AWARD_NOT_FOUND" });
  });
  it("reconcileAll finds and completes interrupted decisions and reports nothing for healthy awards", async () => {
    const h = await harness(false);
    expect(await h.repo.reconcileAll()).toEqual([]);
    h.awards.failNextWrite = new Error("process died");
    await expect(h.repo.record(prepare(h))).rejects.toBeDefined();
    expect(await h.repo.reconcileAll()).toEqual([{ awardId: "a-1", repaired: ["award", "tender"], consistent: true }]);
    expect(await h.repo.reconcileAll()).toEqual([]);
  });
  it("findReconciliationCandidates lists only awards whose decision is not fully applied (Stage 6G)", async () => {
    const h = await harness(false);
    expect(await h.repo.findReconciliationCandidates()).toEqual([]); // a healthy pending award has nothing to finish
    h.awards.failNextWrite = new Error("process died");
    await expect(h.repo.record(prepare(h))).rejects.toBeDefined(); // decision stored, award still PendingApproval
    expect(await h.repo.findReconciliationCandidates()).toEqual(["a-1"]);
    h.awards.documents.get("a-1")!.status = "Approved"; // award applied, tender still Closed
    expect(await h.repo.findReconciliationCandidates()).toEqual(["a-1"]);
    expect(await h.repo.findReconciliationCandidates(1)).toEqual(["a-1"]);
    h.tenders.documents.get("t-1")!.status = "Awarded"; // fully applied
    expect(await h.repo.findReconciliationCandidates()).toEqual([]);
  });
  it("reconcileAll reports a record it cannot process as failed-and-retryable instead of aborting the sweep", async () => {
    const h = await harness(false);
    h.awards.failNextWrite = new Error("process died");
    await expect(h.repo.record(prepare(h))).rejects.toBeDefined();
    h.awards.failNextWrite = new Error("still down");
    expect(await h.repo.reconcileAll()).toEqual([{ awardId: "a-1", repaired: [], consistent: false, issue: "the award could not be reconciled; it will be retried" }]);
    expect(await h.repo.reconcileAll()).toEqual([{ awardId: "a-1", repaired: ["award", "tender"], consistent: true }]);
  });
});

function toDoc(input: { decision: AwardDecision }) {
  return { _id: input.decision.decisionId, ...input.decision.toProps() };
}

describe("indexes, history and the awards collection (fake collections)", () => {
  it("declares a unique awardId index and a tenderId+decidedAt index for decisions", async () => {
    const h = await harness(false);
    expect(h.decisions.indexes.find((i) => i.name === "awardId_unique")).toMatchObject({ spec: { awardId: 1 }, unique: true });
    expect(h.decisions.indexes.find((i) => i.name === "tenderId_decidedAt")).toMatchObject({ spec: { tenderId: 1, decidedAt: -1 } });
  });
  it("declares a unique evaluationReportId index on awards, and a second award from the same report is refused", async () => {
    const h = await harness(false);
    expect(h.awards.indexes.find((i) => i.name === "evaluationReportId_unique")).toMatchObject({ spec: { evaluationReportId: 1 }, unique: true });
    await h.repo.record(prepare(h, "Rejected")); // the first award is decided; a replacement from the SAME report is still refused
    const again = Award.create({ awardId: "a-2", tenderId: "t-1", evaluationReportId: "r-1", recommendedBidId: "b-1", selectedSupplierId: "s-1", createdBy: "system", now: NOW });
    expect(await catchAsyncError(() => h.awardRepo.create(again))).toMatchObject({ code: "DUPLICATE_AWARD" });
  });
  it("returns the history oldest first and exposes no update or delete operation", async () => {
    const h = await harness(false);
    await h.repo.record(prepare(h, "Rejected"));
    expect((await h.repo.findByTenderId("t-1")).map((d) => d.decisionId)).toEqual(["d-Rejected"]);
    expect(Object.getOwnPropertyNames(MongoAwardDecisionRepository.prototype).filter((n) => /update|delete|remove|save|replace/i.test(n))).toEqual([]);
  });
  it("turns a corrupt stored decision into a safe repository error", async () => {
    const h = await harness(false);
    await h.decisions.insertOne({ _id: "bad", awardId: "a-1", tenderId: "t-1", decision: "Maybe", decidedAt: NOW });
    await expect(h.repo.findByAwardId("a-1")).rejects.toMatchObject({ code: "AWARD_REPOSITORY_ERROR" });
  });
  it("the stored award document keeps its immutable references untouched by a decision", async () => {
    const h = await harness(false);
    const before = toAwardDocument(h.award);
    await h.repo.record(prepare(h, "Rejected"));
    const after = h.awards.documents.get("a-1")!;
    for (const k of ["tenderId", "evaluationReportId", "recommendedBidId", "selectedSupplierId", "createdBy", "createdAt"] as const) expect(after[k]).toEqual(before[k]);
  });
});
