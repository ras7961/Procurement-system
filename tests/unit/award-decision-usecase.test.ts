import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { Evaluation } from "@/entities/Evaluation";
import { generateId } from "@/shared/utilities/uuid";
import { AWARD_PREPARATION_ACTOR } from "@/usecases/award/PrepareAwardUseCase";
import { addUser, buildAwardScenario, type ScenarioOptions, type ScenarioRepos } from "../support/awardScenario";
import { TENDER_NOW, catchAsyncError } from "../support/fixtures";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// All tests here use IN-MEMORY test doubles (no MongoDB, no fake Mongo collections): they prove the use-case rules. The Mongo
// repository code is tested in award-decision-repository.test.ts (fake collections) and the real-MongoDB suite (skipped here).
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

const repos = () => world as unknown as ScenarioRepos;
const HOUR = 3_600_000;

async function setup(options: ScenarioOptions = {}, officialRole = "Administrator", { authority = true } = {}) {
  world.clock.now = TENDER_NOW;
  const s = await buildAwardScenario(repos(), options);
  const award = await world.prepareAward.prepare(s.tenderId);
  const official = await addUser(world, officialRole);
  if (authority) await grant(official.userId, s.tenderId);
  return { ...s, award, official };
}
async function grant(userId: string, tenderId: string, expiresAt: Date | null = new Date(TENDER_NOW.getTime() + 24 * HOUR)) {
  const row = AwardApprovalAuthority.assign({ authorityId: generateId(), userId, tenderId, assignedBy: "test-admin", now: TENDER_NOW, expiresAt });
  await world.authorities.create(row);
  return row;
}
const input = (s: { award: { awardId: string }; official: { userId: string } }, justification = "Reviewed the report.") => ({ actingUserId: s.official.userId, awardId: s.award.awardId, justification });
const status = async (tenderId: string) => (await world.tenders.findById(tenderId))!.status;

describe("internal award preparation", () => {
  it("prepares a PendingApproval award from the report, with ids derived from stored data and the system as creator", async () => {
    const s = await setup();
    expect(s.award).toMatchObject({ status: "PendingApproval", tenderId: s.tenderId, recommendedBidId: s.bid.bidId, selectedSupplierId: s.supplier.supplierId, createdBy: AWARD_PREPARATION_ACTOR, version: 1 });
  });
  it("is idempotent: preparing again returns the existing award and never resets a decided one", async () => {
    const s = await setup();
    expect((await world.prepareAward.prepare(s.tenderId)).awardId).toBe(s.award.awardId);
    await world.decideAward.reject(input(s));
    expect(await world.prepareAward.prepare(s.tenderId)).toMatchObject({ awardId: s.award.awardId, status: "Rejected" });
  });
  it("refuses to prepare without a valid report or recommendation, and the trigger reports failures instead of throwing", async () => {
    const s = await buildAwardScenario(repos(), { recommend: "none" });
    const before = world.loggedErrors.length;
    await expect(world.prepareAward.prepare(s.tenderId)).rejects.toMatchObject({ code: "AWARD_PRECONDITION_FAILED" });
    await expect(world.prepareAward.onEvaluationReportSubmitted(s.tenderId)).resolves.toBeUndefined();
    expect(world.loggedErrors.length).toBe(before + 1);
    expect(await world.awards.findByTenderId(s.tenderId)).toBeNull();
  });
  it("is not reachable with a bid or supplier chosen by a caller (its only input is the tender id)", () => {
    expect(world.prepareAward.prepare.length).toBe(1);
  });
});

describe("decisions", () => {
  it("approves: award Approved, a full decision record, and ONLY then the tender is Awarded", async () => {
    const s = await setup();
    world.clock.now = new Date(TENDER_NOW.getTime() + HOUR);
    const r = await world.decideAward.approve({ ...input(s), justification: "  Meets all criteria  " });
    expect(r.tenderAwarded).toBe(true);
    expect(r.award).toMatchObject({ status: "Approved", version: 2, evaluationReportId: s.award.evaluationReportId, recommendedBidId: s.bid.bidId, selectedSupplierId: s.supplier.supplierId });
    expect(r.decision).toMatchObject({
      awardId: s.award.awardId, tenderId: s.tenderId, evaluationReportId: s.award.evaluationReportId, recommendedBidId: s.bid.bidId, selectedSupplierId: s.supplier.supplierId,
      decision: "Approved", decidedBy: s.official.userId, decidedAt: world.clock.now.toISOString(), justification: "Meets all criteria", awardVersionBefore: 1, awardVersionAfter: 2,
    });
    expect(await status(s.tenderId)).toBe("Awarded");
  });
  for (const [method, expected] of [["reject", "Rejected"], ["returnForReevaluation", "ReturnedForReevaluation"]] as const) {
    it(`${method}: records the decision and never sets the tender to Awarded`, async () => {
      const s = await setup();
      const r = await world.decideAward[method](input(s, "Not acceptable."));
      expect(r).toMatchObject({ tenderAwarded: false, award: { status: expected }, decision: { decision: expected, justification: "Not acceptable." } });
      expect(await status(s.tenderId)).toBe("Closed");
    });
  }
  it("still lets a human reject or return when the recommended bid has since been withdrawn, but never approve it", async () => {
    const s = await setup();
    await world.bids.updateStatus(s.bid.bidId, "Withdrawn");
    await expect(world.decideAward.approve(input(s))).rejects.toMatchObject({ code: "AWARD_PRECONDITION_FAILED" });
    expect(await status(s.tenderId)).toBe("Closed");
    expect((await world.decideAward.reject(input(s))).award.status).toBe("Rejected");
  });
  it("requires a justification for every decision", async () => {
    const s = await setup();
    for (const method of ["approve", "reject", "returnForReevaluation"] as const) {
      for (const bad of ["", "   ", undefined as unknown as string, 5 as unknown as string, "x".repeat(2001)]) {
        await expect(world.decideAward[method]({ ...input(s), justification: bad })).rejects.toMatchObject({ code: "INVALID_AWARD_DECISION" });
      }
    }
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toEqual([]);
  });
});

describe("authority (Stage 6A) is required, for the specific tender", () => {
  it("refuses an official with no authority, whatever their role (Administrator, Broker, committee member)", async () => {
    for (const role of ["Administrator", "Procurement Broker", "Evaluation Committee"]) {
      const s = await setup({}, role, { authority: false });
      const e = await catchAsyncError(() => world.decideAward.approve(input(s)));
      expect(e).toMatchObject({ code: "AWARD_AUTHORITY_DENIED", details: { reason: "NO_ACTIVE_AUTHORITY" } });
      expect(await status(s.tenderId)).toBe("Closed");
    }
  });
  it("refuses an authority for another tender", async () => {
    const s = await setup({}, "Administrator", { authority: false });
    const other = await buildAwardScenario(repos());
    await grant(s.official.userId, other.tenderId);
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED", details: { reason: "NO_ACTIVE_AUTHORITY" } });
  });
  it("refuses an expired authority, a revoked authority, an inactive official and a Supplier", async () => {
    const expired = await setup({}, "Administrator", { authority: false });
    await grant(expired.official.userId, expired.tenderId, new Date(TENDER_NOW.getTime() + HOUR));
    world.clock.now = new Date(TENDER_NOW.getTime() + 2 * HOUR); // the authority has lapsed by now
    expect(await catchAsyncError(() => world.decideAward.approve(input(expired)))).toMatchObject({ details: { reason: "AUTHORITY_EXPIRED" } });

    world.clock.now = TENDER_NOW;
    const revoked = await setup({}, "Administrator", { authority: false });
    const row = await grant(revoked.official.userId, revoked.tenderId);
    row.revoke("test-admin", "withdrawn", TENDER_NOW);
    await world.authorities.revoke(row, { expectedVersion: 1 });
    expect(await catchAsyncError(() => world.decideAward.approve(input(revoked)))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED" });

    const s = await setup({}, "Administrator", { authority: false });
    const inactive = await addUser(world, "Administrator", "Inactive");
    await grant(inactive.userId, s.tenderId);
    expect(await catchAsyncError(() => world.decideAward.approve({ ...input(s), actingUserId: inactive.userId }))).toMatchObject({ code: "UNAUTHORIZED_ACCESS" });

    const supplierUser = await addUser(world, "Supplier");
    await grant(supplierUser.userId, s.tenderId);
    expect(await catchAsyncError(() => world.decideAward.approve({ ...input(s), actingUserId: supplierUser.userId }))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED", details: { reason: "USER_NOT_ELIGIBLE" } });
    for (const t of [expired, revoked, s]) expect(await status(t.tenderId)).toBe("Closed");
  });
  it("refuses unauthenticated or unknown users", async () => {
    const s = await setup();
    for (const actingUserId of ["", undefined as unknown as string, "ghost-user"]) {
      expect(await catchAsyncError(() => world.decideAward.approve({ ...input(s), actingUserId }))).toMatchObject({ code: "UNAUTHORIZED_ACCESS" });
    }
  });
  it("does not let user:manage or evaluation:read stand in for authority (an Administrator without an assignment is refused, see above)", async () => {
    const dir = join(__dirname, "..", "..", "src", "usecases", "award");
    for (const f of readdirSync(dir).filter((x) => /DecideAward/.test(x))) {
      const code = readFileSync(join(dir, f), "utf8").split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join("\n"); // comments may name them
      expect(code).not.toMatch(/user:manage|evaluation:read/);
    }
  });
});

describe("separation of duties (from real Stage 3 data)", () => {
  it("refuses the tender's Broker even with a valid authority", async () => {
    const s = await setup({}, "Procurement Broker", { authority: false });
    const tender = (await world.tenders.findById(s.tenderId))!;
    const broker = { userId: tender.brokerId };
    await grant(broker.userId, s.tenderId);
    expect(await catchAsyncError(() => world.decideAward.approve({ ...input(s), actingUserId: broker.userId }))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED", details: { reason: "TENDER_BROKER" } });
    expect(await status(s.tenderId)).toBe("Closed");
  });
  it("refuses a committee member with an assignment (Active or Removed), who authored an evaluation, or who submitted the report", async () => {
    const assigned = await setup({}, "Evaluation Committee");
    await world.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: assigned.tenderId, evaluatorId: assigned.official.userId, assignedBy: "x", now: TENDER_NOW }));
    expect(await catchAsyncError(() => world.decideAward.approve(input(assigned)))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED", details: { reason: "EVALUATION_PARTICIPANT" } });

    const removed = await setup({}, "Evaluation Committee");
    const a = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: removed.tenderId, evaluatorId: removed.official.userId, assignedBy: "x", now: TENDER_NOW });
    a.remove("x", TENDER_NOW);
    await world.assignments.create(a);
    expect(await catchAsyncError(() => world.decideAward.reject(input(removed)))).toMatchObject({ details: { reason: "EVALUATION_PARTICIPANT" } });

    const author = await setup({}, "Evaluation Committee");
    await world.evaluations.create(Evaluation.create({ evaluationId: generateId(), bid: author.bid, evaluatorId: author.official.userId, methodology: "LowestEvaluatedPrice", now: TENDER_NOW }));
    expect(await catchAsyncError(() => world.decideAward.returnForReevaluation(input(author)))).toMatchObject({ details: { reason: "EVALUATION_PARTICIPANT" } });

    const member = await addUser(world, "Evaluation Committee");
    const sub = await buildAwardScenario(repos(), { submittedBy: member.userId });
    const submitter = { ...sub, award: await world.prepareAward.prepare(sub.tenderId), official: member };
    await grant(member.userId, sub.tenderId);
    expect(await catchAsyncError(() => world.decideAward.approve(input(submitter)))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED", details: { reason: "EVALUATION_PARTICIPANT" } });
    for (const t of [assigned, removed, author, submitter]) expect(await status(t.tenderId)).toBe("Closed");
  });
  it("lets an unrelated committee member (not assigned, no evaluations) decide when they hold an authority", async () => {
    const s = await setup({}, "Evaluation Committee");
    expect((await world.decideAward.approve(input(s))).award.status).toBe("Approved");
    expect(await status(s.tenderId)).toBe("Awarded");
  });
  it("fails closed when participation cannot be established (no report)", async () => {
    const s = await setup();
    const tenderReports = world.reports as unknown as { findByTenderId: (id: string) => Promise<unknown>; findAllByTenderId: (id: string) => Promise<unknown> };
    const original = tenderReports.findByTenderId.bind(world.reports);
    const originalAll = tenderReports.findAllByTenderId.bind(world.reports);
    tenderReports.findByTenderId = async () => null;
    tenderReports.findAllByTenderId = async () => [];
    try {
      expect(await catchAsyncError(() => world.decideAward.reject(input(s)))).toMatchObject({ code: "AWARD_INCONSISTENT" });
    } finally {
      tenderReports.findByTenderId = original;
      tenderReports.findAllByTenderId = originalAll;
    }
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
  });
});

describe("separation of duties: review findings (behaviour pinned by tests)", () => {
  it("is data-based, not role-based: a former committee member who now holds another role is still excluded, one who sat on ANOTHER tender is not", async () => {
    const s = await setup({}, "Administrator"); // role Administrator, but with a committee assignment on THIS tender
    await world.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: s.official.userId, assignedBy: "x", now: TENDER_NOW }));
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED", details: { reason: "EVALUATION_PARTICIPANT" } });

    const t = await setup({}, "Evaluation Committee");
    const elsewhere = await buildAwardScenario(repos());
    await world.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: elsewhere.tenderId, evaluatorId: t.official.userId, assignedBy: "x", now: TENDER_NOW }));
    expect((await world.decideAward.approve(input(t))).award.status).toBe("Approved");
  });
  it("a Broker of a DIFFERENT tender is not excluded by the Broker rule (they still need authority)", async () => {
    const s = await setup({}, "Procurement Broker");
    expect((await world.tenders.findById(s.tenderId))!.brokerId).not.toBe(s.official.userId);
    expect((await world.decideAward.approve(input(s))).award.status).toBe("Approved");
  });
  it("authority is checked BEFORE participation, so a participant without authority learns nothing about the rules", async () => {
    const s = await setup({}, "Evaluation Committee", { authority: false });
    await world.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: s.official.userId, assignedBy: "x", now: TENDER_NOW }));
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED" });
  });
  it("finds an evaluator whose evaluation is beyond the first page of evaluations (paging is exhaustive)", async () => {
    const s = await setup({}, "Evaluation Committee");
    for (let i = 0; i < 501; i += 1) await world.evaluations.create(Evaluation.create({ evaluationId: generateId(), bid: s.bid, evaluatorId: `other-evaluator-${i}`, methodology: "LowestEvaluatedPrice", now: TENDER_NOW }));
    await world.evaluations.create(Evaluation.create({ evaluationId: generateId(), bid: s.bid, evaluatorId: s.official.userId, methodology: "LowestEvaluatedPrice", now: new Date(TENDER_NOW.getTime() - 86_400_000) })); // oldest: last in newest-first order
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED", details: { reason: "EVALUATION_PARTICIPANT" } });
    expect(await status(s.tenderId)).toBe("Closed");
  });
  it("fails closed (nothing written) when participation data cannot be read", async () => {
    const s = await setup();
    const original = world.assignments.findByTenderId.bind(world.assignments);
    world.assignments.findByTenderId = async () => { throw new Error("assignments unavailable"); };
    try {
      await expect(world.decideAward.approve(input(s))).rejects.toThrow("assignments unavailable");
    } finally {
      world.assignments.findByTenderId = original;
    }
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toEqual([]);
    expect(await status(s.tenderId)).toBe("Closed");
  });
  it("the same exclusion applies to approve, reject and return", async () => {
    for (const method of ["approve", "reject", "returnForReevaluation"] as const) {
      const s = await setup({}, "Evaluation Committee");
      await world.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: s.official.userId, assignedBy: "x", now: TENDER_NOW }));
      expect(await catchAsyncError(() => world.decideAward[method](input(s)))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED" });
      expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
    }
  });
});

describe("state and consistency rules", () => {
  it("refuses when the tender is not Closed (e.g. Cancelled or already Awarded) and when the award is not PendingApproval", async () => {
    const s = await setup();
    const t = (await world.tenders.findById(s.tenderId))!;
    await world.tenders.updateStatus(t.tenderId, "Awarded");
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "INVALID_TENDER_STATUS" });
    const d = await setup();
    await world.decideAward.reject(input(d));
    for (const method of ["approve", "reject", "returnForReevaluation"] as const) {
      expect(await catchAsyncError(() => world.decideAward[method](input(d)))).toMatchObject({ code: "INVALID_AWARD_STATUS" });
    }
    expect((await world.awards.findById(d.award.awardId))!.status).toBe("Rejected");
    expect(await world.awardDecisions.findByAwardId(d.award.awardId)).toHaveLength(1);
  });
  it("refuses an approval when the award's stored bid, supplier or report no longer matches the report", async () => {
    for (const patch of [{ recommendedBidId: "other-bid" }, { selectedSupplierId: "other-supplier" }, { evaluationReportId: "other-report" }]) {
      const s = await setup();
      const props = (await world.awards.findById(s.award.awardId))!.toProps();
      const tampered = (await import("@/entities/Award")).Award.restore({ ...props, ...patch });
      world.awards.forceRestore(tampered);
      expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_INCONSISTENT" });
      expect(await status(s.tenderId)).toBe("Closed");
    }
  });
  it("cannot be told a different bid or supplier: decisions accept no such input and the award's references never change", async () => {
    const s = await setup();
    const r = await world.decideAward.approve({ ...input(s), recommendedBidId: "x", selectedSupplierId: "y", decidedBy: "someone-else" } as never);
    expect(r.award).toMatchObject({ recommendedBidId: s.bid.bidId, selectedSupplierId: s.supplier.supplierId });
    expect(r.decision.decidedBy).toBe(s.official.userId);
  });
});

describe("concurrency, duplicates and failures", () => {
  it("lets exactly one of two simultaneous decisions win", async () => {
    const s = await setup();
    const second = await addUser(world, "Administrator");
    await grant(second.userId, s.tenderId);
    const results = await Promise.allSettled([world.decideAward.approve(input(s)), world.decideAward.reject({ ...input(s), actingUserId: second.userId })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toHaveLength(1);
  });
  it("detects a decision that lands between the read and the write (version-conditional write)", async () => {
    const s = await setup();
    const rival = await addUser(world, "Administrator");
    await grant(rival.userId, s.tenderId);
    world.awardDecisions.beforeWrite = async () => { await world.decideAward.reject({ ...input(s), actingUserId: rival.userId }); };
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_MODIFIED" });
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("Rejected");
    expect(await status(s.tenderId)).toBe("Closed");
  });
  it("leaves award, decisions and tender unchanged when the decision cannot be stored", async () => {
    const s = await setup();
    world.awardDecisions.failAt = "decisionInsert";
    await expect(world.decideAward.approve(input(s))).rejects.toThrow("injected");
    world.awardDecisions.failAt = null;
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toEqual([]);
    expect(await status(s.tenderId)).toBe("Closed");
  });
  it("after an interruption (decision stored, award not yet updated) the next decision attempt FINISHES the first decision and is then refused; the tender is Awarded only now", async () => {
    const s = await setup();
    world.awardDecisions.failAt = "awardUpdate";
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_APPROVAL_INCOMPLETE" });
    world.awardDecisions.failAt = null;
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
    expect(await status(s.tenderId)).toBe("Closed");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toHaveLength(1);
    // A different official now tries to REJECT: the interrupted approval is completed first and wins; the rejection is refused.
    const other = await addUser(world, "Administrator");
    await grant(other.userId, s.tenderId);
    expect(await catchAsyncError(() => world.decideAward.reject({ ...input(s), actingUserId: other.userId }))).toMatchObject({ code: "INVALID_AWARD_STATUS" });
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("Approved");
    expect(await status(s.tenderId)).toBe("Awarded");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toHaveLength(1);
  });
  it("never leaves the tender Awarded without an approval, and the interrupted tender step is completed by reconciliation", async () => {
    const s = await setup();
    world.awardDecisions.failAt = "tenderUpdate";
    expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ code: "AWARD_APPROVAL_INCOMPLETE" });
    world.awardDecisions.failAt = null;
    expect(await status(s.tenderId)).toBe("Closed");
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("Approved");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toHaveLength(1);
    const { CompleteAwardApprovalUseCase } = await import("@/usecases/award/CompleteAwardApprovalUseCase");
    const complete = new CompleteAwardApprovalUseCase(world.awardDecisions);
    expect(await complete.execute(s.award.awardId)).toEqual({ awardId: s.award.awardId, repaired: ["tender"], consistent: true });
    expect(await status(s.tenderId)).toBe("Awarded");
    expect(await complete.execute(s.award.awardId)).toMatchObject({ repaired: [], consistent: true });
    expect(await complete.executeAll()).toEqual([]);
  });
  it("reconciliation of a rejected award can never award the tender", async () => {
    const s = await setup();
    await world.decideAward.reject(input(s));
    const { CompleteAwardApprovalUseCase } = await import("@/usecases/award/CompleteAwardApprovalUseCase");
    expect(await new CompleteAwardApprovalUseCase(world.awardDecisions).execute(s.award.awardId)).toMatchObject({ repaired: [], consistent: true });
    expect(await status(s.tenderId)).toBe("Closed");
  });
  it("keeps the full decision history, append-only", async () => {
    const s = await setup();
    await world.decideAward.returnForReevaluation(input(s, "Please re-score."));
    const history = await world.awardDecisions.findByTenderId(s.tenderId);
    expect(history.map((d) => [d.decision, d.decidedBy, d.justification])).toEqual([["ReturnedForReevaluation", s.official.userId, "Please re-score."]]);
    expect(Object.isFrozen(history[0]!.toProps()) || typeof (history[0] as unknown as Record<string, unknown>).update === "undefined").toBe(true);
  });
  it("a returned award stays as history: it is not replaced because the report is unique per tender (needs a reevaluation workflow, see report)", async () => {
    const s = await setup();
    await world.decideAward.returnForReevaluation(input(s));
    expect((await world.prepareAward.prepare(s.tenderId)).awardId).toBe(s.award.awardId);
    expect((await world.awards.findAll({ tenderId: s.tenderId })).length).toBe(1);
  });
});

describe("no bypass", () => {
  const src = join(__dirname, "..", "..", "src");
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else if (/\.tsx?$/.test(e.name)) files.push(join(d, e.name)); } };
  walk(src);
  it("only the award decision repository writes the Awarded tender status", () => {
    const writers = files.filter((f) => /status:\s*"Awarded"|updateStatus\([^)]*"Awarded"/.test(readFileSync(f, "utf8")));
    expect(writers.map((f) => f.slice(src.length))).toEqual(["/repositories/MongoAwardDecisionRepository.ts"]);
  });
  it("award modules import no AI and no contract code (no AI decisions, no Stage 6D integration)", () => {
    for (const f of files.filter((x) => /[\\/]usecases[\\/]award[\\/]|AwardDecision|AwardController/.test(x))) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/from "@\/(usecases\/ai|usecases\/contract|entities\/Contract|interfaces\/services\/AIService|infrastructure\/ai)/);
    }
  });
  it("only DecideAwardUseCase calls the decision repository's record()", () => {
    const callers = files.filter((f) => /\.record\(\{ award/.test(readFileSync(f, "utf8")) || /decisions\.record\(/.test(readFileSync(f, "utf8")));
    expect(callers.map((f) => f.slice(src.length))).toEqual(["/usecases/award/DecideAwardUseCase.ts"]);
  });
});
