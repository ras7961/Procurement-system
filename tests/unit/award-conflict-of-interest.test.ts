import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { Evaluation } from "@/entities/Evaluation";
import { EvaluationSetup } from "@/entities/EvaluationSetup";
import { SupplierAffiliation } from "@/entities/SupplierAffiliation";
import { generateId } from "@/shared/utilities/uuid";
import { AwardConflictValidator } from "@/usecases/award/AwardConflictValidator";
import { addUser, buildAwardScenario, type ScenarioOptions, type ScenarioRepos } from "../support/awardScenario";
import { makeBid, TENDER_NOW, catchAsyncError } from "../support/fixtures";
import { createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// IN-MEMORY test doubles only: these prove the conflict-of-interest RULES. Real MongoDB behaviour is in tests/integration.
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

const repos = () => world as unknown as ScenarioRepos;
const HOUR = 3_600_000;
type Decision = "approve" | "reject" | "returnForReevaluation";
const DECISIONS: Decision[] = ["approve", "reject", "returnForReevaluation"];

/** A Closed tender with a prepared award and an official (default role Administrator) who holds a valid Stage 6A authority for it. */
async function scene(options: ScenarioOptions = {}, role = "Administrator", officialId?: string) {
  world.clock.now = TENDER_NOW;
  const official = officialId ? { userId: officialId } : await addUser(world, role);
  const s = await buildAwardScenario(repos(), options);
  const award = await world.prepareAward.prepare(s.tenderId);
  await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: official.userId, tenderId: s.tenderId, assignedBy: "test-admin", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 24 * HOUR) }));
  return { ...s, award, official };
}
const input = (s: { award: { awardId: string }; official: { userId: string } }) => ({ actingUserId: s.official.userId, awardId: s.award.awardId, justification: "Reviewed." });
const tenderStatus = async (id: string) => (await world.tenders.findById(id))!.status;
const evaluator = () => generateId();
const assignment = (tenderId: string, evaluatorId: string, assignedBy: string) => CommitteeAssignment.assign({ assignmentId: generateId(), tenderId, evaluatorId, assignedBy, now: TENDER_NOW });

/** Every decision (approve, reject, return) must be refused with the same reason, and change nothing. */
async function expectRefusedForAll(s: Awaited<ReturnType<typeof scene>>, reason: string) {
  for (const d of DECISIONS) expect(await catchAsyncError(() => world.decideAward[d](input(s)))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED", details: { reason } });
  expect(await tenderStatus(s.tenderId)).toBe("Closed");
  expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
  expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toEqual([]);
}

describe("evaluation setup and assignment participation (every decision)", () => {
  it("refuses whoever ASSIGNED a committee member to this tender", async () => {
    const s = await scene();
    await world.assignments.create(assignment(s.tenderId, evaluator(), s.official.userId));
    await expectRefusedForAll(s, "EVALUATION_SETUP_PARTICIPANT");
  });
  it("refuses whoever REMOVED a committee member (assignment modification record)", async () => {
    const s = await scene();
    const a = assignment(s.tenderId, evaluator(), "someone-else");
    a.remove(s.official.userId, TENDER_NOW);
    await world.assignments.create(a);
    await expectRefusedForAll(s, "EVALUATION_SETUP_PARTICIPANT");
  });
  it("refuses whoever configured the evaluation methodology (setup creator / last updater)", async () => {
    const s = await scene();
    const setup = (await world.setups.findByTenderId(s.tenderId))!;
    await world.setups.save(EvaluationSetup.restore({ ...setup.toJSON(), updatedAt: setup.updatedAt, updatedBy: s.official.userId }));
    await expectRefusedForAll(s, "EVALUATION_SETUP_PARTICIPANT");
  });
  it("still refuses the committee assignee, the evaluation author and the report submitter (existing rules), on all three decisions", async () => {
    const a = await scene();
    await world.assignments.create(assignment(a.tenderId, a.official.userId, "x"));
    await expectRefusedForAll(a, "EVALUATION_PARTICIPANT");
    const b = await scene();
    await world.evaluations.create(Evaluation.create({ evaluationId: generateId(), bid: b.bid, evaluatorId: b.official.userId, methodology: "LowestEvaluatedPrice", now: TENDER_NOW }));
    await expectRefusedForAll(b, "EVALUATION_PARTICIPANT");
    const member = await addUser(world, "Evaluation Committee");
    const c = await scene({ submittedBy: member.userId }, "Administrator", member.userId);
    await expectRefusedForAll(c, "EVALUATION_PARTICIPANT");
  });
  it("is tender-specific: participation in ANOTHER tender, or merely holding a role, excludes nobody", async () => {
    const s = await scene({}, "Procurement Broker"); // a Broker role is not an exclusion by itself (it is not THIS tender's broker)
    const other = await scene();
    await world.assignments.create(assignment(other.tenderId, evaluator(), s.official.userId)); // assigner of ANOTHER tender
    const otherSetup = (await world.setups.findByTenderId(other.tenderId))!;
    await world.setups.save(EvaluationSetup.restore({ ...otherSetup.toJSON(), updatedAt: otherSetup.updatedAt, updatedBy: s.official.userId })); // configurator of ANOTHER tender
    const ab = await world.suppliers.create((await import("../support/fixtures")).makeSupplier({ userId: s.official.userId })); // a supplier profile that bid on nothing here
    await world.affiliations.create(SupplierAffiliation.record({ affiliationId: generateId(), supplierId: ab.supplierId, userId: s.official.userId, basis: "Former employee", recordedBy: "x", now: TENDER_NOW }));
    expect((await world.decideAward.approve(input(s))).award.status).toBe("Approved");
  });
  it("a user with no recorded participation, and an unrelated Administrator, may decide", async () => {
    const s = await scene();
    expect((await world.decideAward.reject(input(s))).award.status).toBe("Rejected");
  });
  it("fails closed when participation cannot be established: no setup, or a repository failure (nothing is decided)", async () => {
    const noSetup = await scene({ setupBy: false });
    expect(await catchAsyncError(() => world.decideAward.approve(input(noSetup)))).toMatchObject({ code: "AWARD_INCONSISTENT" });
    expect(await tenderStatus(noSetup.tenderId)).toBe("Closed");
    for (const [repo, method] of [[world.assignments, "findByTenderId"], [world.setups, "findByTenderId"], [world.evaluations, "findByTenderId"], [world.reports, "findByTenderId"], [world.reports, "findAllByTenderId"]] as const) {
      const s = await scene();
      const target = repo as unknown as Record<string, unknown>;
      const original = target[method] as (...a: unknown[]) => unknown;
      target[method] = async () => { throw new Error("participation data unavailable"); };
      try {
        // Only approval rederives the award basis from the current report, so the basis finder is only required to stop approval; every decision is still stopped by the all-versions report finder the conflict check uses.
        const decisions = repo === world.reports && method === "findByTenderId" ? DECISIONS.filter((d) => d === "approve") : DECISIONS;
        for (const d of decisions) expect(await catchAsyncError(() => world.decideAward[d](input(s)))).toBeInstanceOf(Error);
      } finally { target[method] = original; }
      expect(await tenderStatus(s.tenderId)).toBe("Closed");
      expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toEqual([]);
    }
  });
});

describe("bidder affiliation (every decision)", () => {
  it("refuses a non-Supplier-role account that IS the winning supplier's account, whatever its role", async () => {
    for (const role of ["Administrator", "Procurement Broker", "Evaluation Committee"]) {
      const official = await addUser(world, role);
      const s = await scene({ supplierUserId: official.userId }, role, official.userId);
      await expectRefusedForAll(s, "BIDDER_AFFILIATED");
    }
  });
  it("refuses the account of a LOSING supplier (the winner is not special)", async () => {
    const official = await addUser(world, "Administrator");
    const s = await scene({ rivalUserId: official.userId }, "Administrator", official.userId);
    await expectRefusedForAll(s, "BIDDER_AFFILIATED");
  });
  it("refuses the account of a bidder that WITHDREW its bid (documented policy: having bid at all is participation)", async () => {
    const official = await addUser(world, "Administrator");
    const s = await scene({ rivalUserId: official.userId }, "Administrator", official.userId);
    await world.bids.updateStatus(s.rival.bidId, "Withdrawn");
    expect((await world.bids.findById(s.rival.bidId))!.status).toBe("Withdrawn");
    await expectRefusedForAll(s, "BIDDER_AFFILIATED");
  });
  it("refuses a non-Supplier-role user with a recorded affiliation to the winning or a losing supplier", async () => {
    for (const target of ["winner", "loser"] as const) {
      const s = await scene({}, "Procurement Broker");
      const supplierId = target === "winner" ? s.supplier.supplierId : s.rival.supplierId;
      await world.affiliations.create(SupplierAffiliation.record({ affiliationId: generateId(), supplierId, userId: s.official.userId, basis: "Board member", recordedBy: "registrar", now: TENDER_NOW }));
      await expectRefusedForAll(s, "BIDDER_AFFILIATED");
    }
  });
  it("a Supplier-role account can never hold or use award authority (refused before any conflict check)", async () => {
    const supplierUser = await addUser(world, "Supplier");
    const s = await scene({}, "Supplier", supplierUser.userId);
    for (const d of DECISIONS) expect(await catchAsyncError(() => world.decideAward[d](input(s)))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED" });
  });
  it("affiliation to a supplier that did NOT bid on this tender, and a user with no affiliation, are allowed", async () => {
    const s = await scene();
    const outsider = (await import("../support/fixtures")).makeSupplier();
    await world.suppliers.create(outsider);
    await world.affiliations.create(SupplierAffiliation.record({ affiliationId: generateId(), supplierId: outsider.supplierId, userId: s.official.userId, basis: "Adviser", recordedBy: "registrar", now: TENDER_NOW }));
    expect((await world.decideAward.approve(input(s))).award.status).toBe("Approved");
  });
  it("fails closed on missing affiliation data (a bid whose supplier profile cannot be found) and on an affiliation repository failure", async () => {
    const s = await scene();
    await world.bids.create(makeBid({ tenderId: s.tenderId, supplierId: "ghost-supplier" }));
    for (const d of DECISIONS) expect(await catchAsyncError(() => world.decideAward[d](input(s)))).toMatchObject({ code: "AWARD_INCONSISTENT" });
    expect(await tenderStatus(s.tenderId)).toBe("Closed");

    const t = await scene();
    const original = world.affiliations.findByUserId.bind(world.affiliations);
    world.affiliations.findByUserId = async () => { throw new Error("affiliation store down"); };
    try { for (const d of DECISIONS) expect(await catchAsyncError(() => world.decideAward[d](input(t)))).toBeInstanceOf(Error); } finally { world.affiliations.findByUserId = original; }
    expect(await tenderStatus(t.tenderId)).toBe("Closed");
    expect(await world.awardDecisions.findByAwardId(t.award.awardId)).toEqual([]);
  });
  it("ignores any client-supplied identity: the decision-maker is the authenticated user and extra input fields change nothing", async () => {
    const official = await addUser(world, "Administrator");
    const s = await scene({ supplierUserId: official.userId }, "Administrator", official.userId);
    const innocent = await addUser(world, "Administrator");
    // a forged supplier / affiliation claim cannot clear the real user ...
    const forged = { ...input(s), supplierId: "someone-else", affiliatedSupplierId: "none", conflictFree: true } as never;
    expect(await catchAsyncError(() => world.decideAward.approve(forged))).toMatchObject({ details: { reason: "BIDDER_AFFILIATED" } });
    // ... and another user's id cannot be borrowed to be judged instead of the caller: the caller's id is the one checked.
    expect(await catchAsyncError(() => world.decideAward.approve({ ...input(s), actingUserId: innocent.userId }))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED" });
  });
  it("pages through more than 500 bids and more than 500 affiliations to the end", async () => {
    const tender = (await buildAwardScenario(repos())).tender;
    const actor = "official-x";
    const bids = Array.from({ length: 501 }, (_, i) => ({ supplierId: `s-${i}` }));
    const bidsRepo = { findByTenderId: async (_t: string, f: { limit: number; skip: number }) => bids.slice(f.skip, f.skip + f.limit) };
    const suppliersRepo = { findById: async (id: string) => ({ supplierId: id, userId: `u-${id}` }) };
    const affiliated = SupplierAffiliation.record({ affiliationId: "aff", supplierId: "s-500", userId: actor, basis: "x", recordedBy: "r", now: TENDER_NOW }); // 501st bidder: only on page 2
    const filler = Array.from({ length: 500 }, (_, i) => SupplierAffiliation.record({ affiliationId: `f-${i}`, supplierId: `unrelated-${i}`, userId: actor, basis: "x", recordedBy: "r", now: TENDER_NOW }));
    const all = [...filler, affiliated];
    const affiliationsRepo = { findByUserId: async (_u: string, f: { limit: number; skip: number }) => all.slice(f.skip, f.skip + f.limit) };
    const validator = new AwardConflictValidator(world.assignments, world.setups, world.evaluations, world.reports, bidsRepo as never, suppliersRepo as never, affiliationsRepo as never);
    expect(await catchAsyncError(() => validator.assertNoConflict(actor, tender))).toMatchObject({ details: { reason: "BIDDER_AFFILIATED" } });
    const none = new AwardConflictValidator(world.assignments, world.setups, world.evaluations, world.reports, bidsRepo as never, suppliersRepo as never, { findByUserId: async () => [] } as never);
    expect((await none.assertNoConflict(actor, tender)).length).toBeGreaterThan(0);
  });
});

describe("one centralized validation: race sensitivity, audit and no bypass", () => {
  it("re-checks immediately before the write: a conflict or a revocation that appears mid-request still stops the decision", async () => {
    const s = await scene();
    let calls = 0;
    const original = world.affiliations.findByUserId.bind(world.affiliations);
    world.affiliations.findByUserId = async (...a) => {
      calls += 1;
      if (calls === 2) await world.affiliations.create(SupplierAffiliation.record({ affiliationId: generateId(), supplierId: s.supplier.supplierId, userId: s.official.userId, basis: "Declared late", recordedBy: "r", now: TENDER_NOW }));
      return original(...a);
    };
    try { expect(await catchAsyncError(() => world.decideAward.approve(input(s)))).toMatchObject({ details: { reason: "BIDDER_AFFILIATED" } }); } finally { world.affiliations.findByUserId = original; }
    expect(await tenderStatus(s.tenderId)).toBe("Closed");

    const t = await scene();
    const authority = (await world.authorities.findActiveByUserAndTender(t.official.userId, t.tenderId))!;
    let reads = 0;
    const originalFind = world.authorities.findActiveByUserAndTender.bind(world.authorities);
    world.authorities.findActiveByUserAndTender = async (...a) => {
      reads += 1;
      if (reads === 2) { const row = (await world.authorities.findById(authority.authorityId))!; const v = row.version; row.revoke("admin", "Revoked mid-request", TENDER_NOW); await world.authorities.revoke(row, { expectedVersion: v }); }
      return originalFind(...a);
    };
    try { expect(await catchAsyncError(() => world.decideAward.approve(input(t)))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED" }); } finally { world.authorities.findActiveByUserAndTender = originalFind; }
    expect(await tenderStatus(t.tenderId)).toBe("Closed");
  });
  it("audits who tried what and why it was refused, without supplier, bid or justification content; a refusal before authority names no tender", async () => {
    world.auditEvents.length = 0;
    const official = await addUser(world, "Administrator");
    const s = await scene({ supplierUserId: official.userId }, "Administrator", official.userId);
    await catchAsyncError(() => world.decideAward.reject({ ...input(s), justification: "SECRET-JUSTIFICATION" }));
    const stranger = await addUser(world, "Administrator"); // no authority
    await catchAsyncError(() => world.decideAward.approve({ ...input(s), actingUserId: stranger.userId }));
    const ok = await scene();
    await world.decideAward.approve(input(ok));
    const [refused, noAuthority, recorded] = world.auditEvents as Array<Record<string, unknown>>;
    expect(refused).toMatchObject({ outcome: "refused", decision: "Rejected", actorId: official.userId, awardId: s.award.awardId, tenderId: s.tenderId, code: "AWARD_DECISION_NOT_PERMITTED", reason: "BIDDER_AFFILIATED" });
    expect(noAuthority).toMatchObject({ outcome: "refused", actorId: stranger.userId, code: "AWARD_AUTHORITY_DENIED" });
    expect((noAuthority as { tenderId?: string }).tenderId).toBeUndefined();
    expect(recorded).toMatchObject({ outcome: "recorded", decision: "Approved", actorId: ok.official.userId, tenderId: ok.tenderId });
    expect((recorded as { checksApplied: string[] }).checksApplied).toEqual(expect.arrayContaining(["TENDER_BROKER", "EVALUATION_SETUP", "BIDDER_AFFILIATION"]));
    const text = JSON.stringify(world.auditEvents);
    for (const secret of ["SECRET-JUSTIFICATION", s.supplier.supplierId, s.bid.bidId, "supplierId", "bidId"]) expect(text).not.toContain(secret);
  });
  it("a failing audit sink never changes the outcome of a decision", async () => {
    const s = await scene();
    const { DecideAwardUseCase } = await import("@/usecases/award/DecideAwardUseCase");
    const { ValidateAwardApprovalAuthorityUseCase } = await import("@/usecases/award/ValidateAwardApprovalAuthorityUseCase");
    const uc = new DecideAwardUseCase({ users: world.users, tenders: world.tenders, reports: world.reports, bids: world.bids, suppliers: world.suppliers }, world.awards, world.awardDecisions, world.conflictValidator, new ValidateAwardApprovalAuthorityUseCase(world.users, world.roles, world.tenders, world.authorities, () => world.clock.now), () => world.clock.now, undefined, () => { throw new Error("log sink down"); });
    expect((await uc.approve(input(s))).award.status).toBe("Approved");
  });
  it("there is no alternate decision route: only DecideAwardUseCase records decisions and every decision runs the validator", () => {
    const src = join(__dirname, "..", "..", "src");
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else if (/\.tsx?$/.test(e.name)) files.push(join(d, e.name)); } };
    walk(src);
    const text = (f: string) => readFileSync(f, "utf8");
    const base = (list: string[]) => list.map((f) => f.split("/").pop()).sort();
    // Stage 7: AwardApproverDirectory runs the same validator READ-ONLY to decide who is notified that an award awaits a decision; it records nothing (the next assertion still allows only DecideAwardUseCase to record decisions).
    expect(base(files.filter((f) => /\.assertNoConflict\(/.test(text(f))))).toEqual(["AwardApproverDirectory.ts", "DecideAwardUseCase.ts"]);
    expect(base(files.filter((f) => /(awardDecisions|decisions)\.record\(/.test(text(f))))).toEqual(["DecideAwardUseCase.ts"]);
    const decide = text(files.find((f) => /DecideAwardUseCase\.ts$/.test(f))!);
    expect(decide.match(/assertNoConflict\(/g)).toHaveLength(2); // before the approval re-verification AND right before the write
    expect(decide).not.toMatch(/assertSeparationOfDuties/);
  });
});
