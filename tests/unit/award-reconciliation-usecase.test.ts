import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { EvaluationReport } from "@/entities/EvaluationReport";
import { Reevaluation } from "@/entities/Reevaluation";
import { generateId } from "@/shared/utilities/uuid";
import { AwardReconciliationUseCase } from "@/usecases/award/AwardReconciliationUseCase";
import { addUser, buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { TENDER_NOW, catchAsyncError } from "../support/fixtures";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// IN-MEMORY test doubles only (no MongoDB, no fake collections): these prove the use case's rules and isolation. The Mongo candidate
// discovery and the conditional writes are tested in award-decision-repository.test.ts (fake collections) and, against a real server,
// in tests/integration/mongo-award-reconciliation.test.ts.
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
// A FRESH world per test: records left by one scenario (for example an unrecoverable one) must not leak into the next count.
beforeEach(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterEach(() => world.dispose());

const repos = () => world as unknown as ScenarioRepos;
const HOUR = 3_600_000;
const reconciler = () => new AwardReconciliationUseCase(world.awardDecisions, world.awards, world.reports, world.reevaluations, world.prepareAward, () => world.clock.now);

async function interrupted(decision: "approve" | "reject" | "returnForReevaluation", failAt: "awardUpdate" | "tenderUpdate" = "awardUpdate") {
  world.clock.now = TENDER_NOW;
  const s = await buildAwardScenario(repos(), {});
  const award = await world.prepareAward.prepare(s.tenderId);
  const official = await addUser(world, "Administrator");
  await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: official.userId, tenderId: s.tenderId, assignedBy: "test-admin", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 24 * HOUR) }));
  world.awardDecisions.failAt = failAt;
  const error = await catchAsyncError(() => world.decideAward[decision]({ actingUserId: official.userId, awardId: award.awardId, justification: "Reviewed." }));
  world.awardDecisions.failAt = null;
  expect(error.name).toMatch(/Incomplete|Approval/);
  return { ...s, award, official };
}
const awardStatus = async (id: string) => (await world.awards.findById(id))!.status;
const tenderStatus = async (id: string) => (await world.tenders.findById(id))!.status;

describe("reconciling interrupted decisions", () => {
  it("completes an interrupted APPROVAL (award, then tender), and a second run finds nothing to do", async () => {
    const s = await interrupted("approve");
    expect(await awardStatus(s.award.awardId)).toBe("PendingApproval");
    const run = await reconciler().run();
    expect(run).toMatchObject({ skipped: false, decisionsCompleted: 1, reconciled: 1, failed: 0, recoverableFailures: 0, unrecoverableInconsistencies: 0 });
    expect(await awardStatus(s.award.awardId)).toBe("Approved");
    expect(await tenderStatus(s.tenderId)).toBe("Awarded");
    const again = await reconciler().run();
    expect(again).toMatchObject({ inspected: 0, reconciled: 0, failed: 0 });
  });

  it("completes an approval that was interrupted AFTER the award update (tender still Closed)", async () => {
    const s = await interrupted("approve", "tenderUpdate");
    expect(await awardStatus(s.award.awardId)).toBe("Approved");
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    expect((await reconciler().run()).decisionsCompleted).toBe(1);
    expect(await tenderStatus(s.tenderId)).toBe("Awarded");
  });

  it("completes interrupted REJECTIONS and RETURNS without touching the tender", async () => {
    for (const [decision, expected] of [["reject", "Rejected"], ["returnForReevaluation", "ReturnedForReevaluation"]] as const) {
      const s = await interrupted(decision);
      expect((await reconciler().run()).decisionsCompleted).toBeGreaterThanOrEqual(1);
      expect(await awardStatus(s.award.awardId)).toBe(expected);
      expect(await tenderStatus(s.tenderId)).toBe("Closed");
    }
  });

  it("leaves a healthy pending award alone: it never approves, rejects, returns or creates a contract", async () => {
    world.clock.now = TENDER_NOW;
    const s = await buildAwardScenario(repos(), {});
    const award = await world.prepareAward.prepare(s.tenderId);
    const decisionsBefore = (await world.awardDecisions.findByTenderId(s.tenderId)).length;
    const run = await reconciler().run();
    expect(run).toMatchObject({ reconciled: 0, failed: 0 });
    expect(await awardStatus(award.awardId)).toBe("PendingApproval");
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    expect(await world.awardDecisions.findByTenderId(s.tenderId)).toHaveLength(decisionsBefore);
    expect(await world.contracts.findByAwardId(award.awardId)).toBeNull();
  });

  it("changes no history: decision records, reports and evaluations are identical before and after", async () => {
    const s = await interrupted("approve");
    const snapshot = async () => JSON.stringify({
      decisions: (await world.awardDecisions.findByTenderId(s.tenderId)).map((d) => d.toJSON()),
      reports: (await world.reports.findAllByTenderId(s.tenderId)).map((r) => r.toJSON()),
      evaluations: (await world.evaluations.findByTenderId(s.tenderId, { limit: 100, skip: 0 })).map((e) => e.toJSON()),
    });
    const before = await snapshot();
    await reconciler().run();
    expect(await snapshot()).toBe(before);
    expect(await world.contracts.findByAwardId(s.award.awardId)).toBeNull();
  });

  it("counts a candidate that someone else already repaired as already consistent", async () => {
    const s = await interrupted("approve");
    await world.awardDecisions.reconcile(s.award.awardId); // a request-driven recovery got there first
    const stub = { ...world.awardDecisions, findReconciliationCandidates: async () => [s.award.awardId], reconcile: (id: string) => world.awardDecisions.reconcile(id), findByAwardId: (id: string) => world.awardDecisions.findByAwardId(id) };
    const run = await new AwardReconciliationUseCase(stub as never, world.awards, world.reports, world.reevaluations, world.prepareAward).run();
    expect(run).toMatchObject({ inspected: 1, alreadyConsistent: 1, reconciled: 0, failed: 0 });
  });

  it("is idempotent under concurrent runs: one decision, correct end state, no failures", async () => {
    const s = await interrupted("approve");
    const runs = await Promise.all([reconciler().run(), reconciler().run(), reconciler().run()]);
    expect(runs.every((r) => r.failed === 0)).toBe(true);
    expect(runs.reduce((n, r) => n + r.decisionsCompleted, 0)).toBeGreaterThanOrEqual(1);
    expect(await awardStatus(s.award.awardId)).toBe("Approved");
    expect(await tenderStatus(s.tenderId)).toBe("Awarded");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toHaveLength(1);
  });
});

describe("failures are isolated, classified and retried", () => {
  it("reports a missing award as an UNRECOVERABLE inconsistency and still processes the others", async () => {
    const s = await interrupted("approve");
    const stub = { ...world.awardDecisions, findReconciliationCandidates: async () => ["ghost-award", s.award.awardId], reconcile: (id: string) => world.awardDecisions.reconcile(id), findByAwardId: (id: string) => world.awardDecisions.findByAwardId(id) };
    const run = await new AwardReconciliationUseCase(stub as never, world.awards, world.reports, world.reevaluations, world.prepareAward).run();
    expect(run).toMatchObject({ inspected: 2, decisionsCompleted: 1, failed: 1, unrecoverableInconsistencies: 1, recoverableFailures: 0 });
    expect(run.failures).toEqual([{ kind: "decision", awardId: "ghost-award", recoverable: false, code: "AWARD_NOT_FOUND" }]);
    expect(await awardStatus(s.award.awardId)).toBe("Approved");
  });

  it("fails CLOSED when the tender record is missing: nothing is applied to a tender and the problem is unrecoverable (a tender that is no longer Closed is covered on a real server)", async () => {
    for (const how of ["missing"] as const) {
      const s = await interrupted("approve");
      if (how === "missing") { // the tender record vanished: reads find nothing and writes cannot apply
        const tenders = world.tenders as unknown as { findById: unknown; updateStatus: unknown };
        tenders.findById = async () => null;
        tenders.updateStatus = async () => { throw new Error("tender missing"); };
      }
      const run = await reconciler().run();
      expect(run.unrecoverableInconsistencies).toBeGreaterThanOrEqual(1);
      expect(run.failures.some((f) => f.awardId === s.award.awardId && !f.recoverable)).toBe(true);
      world.dispose(); world = await createInMemoryEvaluationApiWorld();
    }
  });

  it("fails CLOSED on an approval whose award rests on a superseded report: nothing is applied", async () => {
    const s = await interrupted("approve");
    const v1 = (await world.reports.findByTenderId(s.tenderId))!;
    await world.reports.create(EvaluationReport.submit({ reportId: generateId(), tenderId: s.tenderId, submittedBy: "member-9", submittedAt: TENDER_NOW, recommendedBidId: v1.recommendedBidId, summary: "newer", ranking: v1.ranking, version: 2, supersedesReportId: v1.reportId, reevaluationId: "re-x" }));
    const run = await reconciler().run();
    expect(run.failures).toEqual([{ kind: "decision", awardId: s.award.awardId, tenderId: s.tenderId, recoverable: false, code: "STALE_REPORT" }]);
    expect(await awardStatus(s.award.awardId)).toBe("PendingApproval");
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
  });

  it("treats a transient database failure as RECOVERABLE, keeps going, and succeeds on a later run", async () => {
    const a = await interrupted("approve");
    const b = await interrupted("reject");
    let calls = 0;
    const flaky = { ...world.awardDecisions, findReconciliationCandidates: (n?: number) => world.awardDecisions.findReconciliationCandidates(n), findByAwardId: (id: string) => world.awardDecisions.findByAwardId(id),
      reconcile: async (id: string) => { calls += 1; if (id === a.award.awardId && calls === 1) throw new Error("connection reset"); return world.awardDecisions.reconcile(id); } };
    const useCase = new AwardReconciliationUseCase(flaky as never, world.awards, world.reports, world.reevaluations, world.prepareAward);
    const first = await useCase.run();
    expect(first.recoverableFailures).toBe(1);
    expect(first.failures[0]).toMatchObject({ awardId: a.award.awardId, recoverable: true, code: "UNEXPECTED_ERROR" });
    expect(JSON.stringify(first.failures)).not.toMatch(/connection reset/); // no error message ever leaves the use case
    expect(await awardStatus(b.award.awardId)).toBe("Rejected"); // the other record was still processed
    expect(await awardStatus(a.award.awardId)).toBe("PendingApproval");
    const second = await useCase.run();
    expect(second).toMatchObject({ failed: 0, decisionsCompleted: 1 });
    expect(await awardStatus(a.award.awardId)).toBe("Approved");
  });

  it("survives the candidate lookup itself failing (recoverable) and still runs the other steps", async () => {
    const broken = { ...world.awardDecisions, findReconciliationCandidates: async () => { throw new Error("down"); } };
    const run = await new AwardReconciliationUseCase(broken as never, world.awards, world.reports, world.reevaluations, world.prepareAward).run();
    expect(run.recoverableFailures).toBe(1);
  });

  it("honours a stop request and a batch limit, leaving the rest for the next run", async () => {
    const a = await interrupted("approve");
    const b = await interrupted("approve");
    const stopped = await reconciler().run({ shouldContinue: () => false });
    expect(stopped).toMatchObject({ stoppedEarly: true, inspected: 0, reconciled: 0 });
    expect(await awardStatus(a.award.awardId)).toBe("PendingApproval");
    const first = await reconciler().run({ limit: 1 });
    const second = await reconciler().run({ limit: 1 });
    expect(first.decisionsCompleted + second.decisionsCompleted).toBeGreaterThanOrEqual(2);
    expect(await awardStatus(a.award.awardId)).toBe("Approved");
    expect(await awardStatus(b.award.awardId)).toBe("Approved");
  });
});

describe("Stage 6F reevaluation recovery", () => {
  async function returnedWithReplacementReport({ openReevaluation }: { openReevaluation: boolean }) {
    world.clock.now = TENDER_NOW;
    const s = await buildAwardScenario(repos(), {});
    const award = await world.prepareAward.prepare(s.tenderId);
    const official = await addUser(world, "Administrator");
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: official.userId, tenderId: s.tenderId, assignedBy: "test-admin", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 24 * HOUR) }));
    await world.decideAward.returnForReevaluation({ actingUserId: official.userId, awardId: award.awardId, justification: "Another look." });
    const [decision] = await world.awardDecisions.findByAwardId(award.awardId);
    const v1 = (await world.reports.findByTenderId(s.tenderId))!;
    const reevaluation = Reevaluation.open({ reevaluationId: generateId(), tenderId: s.tenderId, round: 2, awardId: award.awardId, decisionId: decision!.decisionId, previousReportId: v1.reportId, reason: "Another look.", initiatedBy: "member-1", now: TENDER_NOW });
    await world.reevaluations.create(reevaluation);
    if (openReevaluation) await world.reports.create(EvaluationReport.submit({ reportId: generateId(), tenderId: s.tenderId, submittedBy: "member-2", submittedAt: TENDER_NOW, recommendedBidId: v1.recommendedBidId, summary: "again", ranking: v1.ranking, version: 2, supersedesReportId: v1.reportId, reevaluationId: reevaluation.reevaluationId }));
    return { ...s, award, reevaluation };
  }

  it("completes a reevaluation whose replacement report is stored, then prepares the replacement award (and never approves it)", async () => {
    const s = await returnedWithReplacementReport({ openReevaluation: true });
    expect((await world.reevaluations.findByAwardId(s.award.awardId))!.status).toBe("Open");
    const run = await reconciler().run();
    expect(run).toMatchObject({ reevaluationsCompleted: 1, awardsRestarted: 1, failed: 0 });
    const done = (await world.reevaluations.findByAwardId(s.award.awardId))!;
    expect(done).toMatchObject({ status: "Completed", replacementReportId: (await world.reports.findByTenderId(s.tenderId))!.reportId });
    const latest = (await world.awards.findByTenderId(s.tenderId))!;
    expect(latest.awardId).not.toBe(s.award.awardId);
    expect(latest.status).toBe("PendingApproval");
    expect(await awardStatus(s.award.awardId)).toBe("ReturnedForReevaluation");
    expect(await world.awardDecisions.findByAwardId(latest.awardId)).toEqual([]);
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    // idempotent: nothing more to do, no second replacement award
    const again = await reconciler().run();
    expect(again).toMatchObject({ reconciled: 0, failed: 0 });
    expect((await world.awards.findByTenderId(s.tenderId))!.awardId).toBe(latest.awardId);
  });

  it("leaves a legitimately open reevaluation (no replacement report yet) and a returned award alone", async () => {
    const s = await returnedWithReplacementReport({ openReevaluation: false });
    const run = await reconciler().run();
    expect(run).toMatchObject({ reconciled: 0, failed: 0 });
    expect((await world.reevaluations.findByAwardId(s.award.awardId))!.status).toBe("Open");
    expect((await world.awards.findByTenderId(s.tenderId))!.awardId).toBe(s.award.awardId);
  });

  it("a COMPLETED reevaluation whose replacement award was never created (the trigger failed): the failure is that record's only, and the next run creates the award", async () => {
    const s = await returnedWithReplacementReport({ openReevaluation: true });
    const failing = { prepare: async () => { throw new Error("db down"); } };
    const run = await new AwardReconciliationUseCase(world.awardDecisions, world.awards, world.reports, world.reevaluations, failing).run();
    expect(run.reevaluationsCompleted).toBe(1); // the earlier step still happened
    expect(run.failures).toContainEqual({ kind: "award-restart", awardId: s.award.awardId, tenderId: s.tenderId, recoverable: true, code: "UNEXPECTED_ERROR" });
    expect((await reconciler().run()).awardsRestarted).toBeGreaterThanOrEqual(1); // retried and done on the next run
  });
});
