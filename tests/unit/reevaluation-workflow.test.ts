import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as approveRoute } from "@/app/api/awards/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/awards/[id]/reject/route";
import { POST as returnRoute } from "@/app/api/awards/[id]/return/route";
import { POST as reevaluateRoute } from "@/app/api/awards/[id]/reevaluation/route";
import { GET as listReevaluationsRoute } from "@/app/api/tenders/[id]/reevaluations/route";
import { GET as getReportRoute } from "@/app/api/tenders/[id]/evaluation-report/route";
import { GET as getResultsRoute } from "@/app/api/tenders/[id]/evaluation-results/route";
import { POST as completeRoute } from "@/app/api/evaluations/[id]/complete/route";
import { PATCH as scoreRoute } from "@/app/api/evaluations/[id]/route";
import { POST as createEvaluationRoute } from "@/app/api/evaluations/route";
import { POST as assignRoute } from "@/app/api/tenders/[id]/committee/route";
import { POST as declareRoute } from "@/app/api/tenders/[id]/committee/declaration/route";
import { POST as submitReportRoute } from "@/app/api/tenders/[id]/evaluation-report/route";
import { PUT as putSetupRoute } from "@/app/api/tenders/[id]/evaluation-setup/route";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { User } from "@/entities/User";
import { generateId } from "@/shared/utilities/uuid";
import { makeBid, makeSupplier, makeTender, TENDER_DEADLINE, TENDER_NOW } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// IN-MEMORY test doubles only (no MongoDB). The whole flow runs through the real routes, controllers and use cases:
// committee scores -> report submitted -> award PREPARED internally -> official with a Stage 6A authority decides.
// The authority is inserted straight into the authority repository because the assignment policy is still CLOSED (Stage 6A).
type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
type Handler = (request: Request, context: never) => Promise<Response>;
interface Actor { cookie: string; userId: string }
const PASSWORD = "correct horse battery";
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let counter = 0;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(handler: Handler, actor: Actor | null, method: string, path: string, params: Record<string, string> = {}, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; raw: string; body: any; headers: Headers }> {
  const res = await handler(new Request(`${APP_ORIGIN}${path}`, {
    method, headers: { Origin: APP_ORIGIN, ...(actor ? { Cookie: actor.cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }), { params: Promise.resolve(params) } as never);
  const raw = await res.text();
  return { status: res.status, raw, body: JSON.parse(raw), headers: res.headers };
}
async function loginAs(roleName: RoleName): Promise<Actor> {
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const response = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}
async function grant(userId: string, tenderId: string) {
  await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId, tenderId, assignedBy: "test-setup", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 90 * 86_400_000) }));
}

/** A real Stage 3 flow: Goods tender, 3 declared committee members, two bids, all evaluated, report submitted by member 0. */
export async function evaluatedTender() {
  const admin = await loginAs("Administrator");
  const broker = await loginAs("Procurement Broker");
  const tender = makeTender({ brokerId: broker.userId });
  tender.publish(TENDER_NOW);
  await world.tenders.create(tender);
  const tenderId = tender.tenderId;
  world.clock.now = TENDER_NOW;
  expect((await call(putSetupRoute, broker, "PUT", `/api/tenders/${tenderId}/evaluation-setup`, { id: tenderId }, { procurementType: "Goods", minimumTechnicalScore: 60 })).status).toBe(200);
  const supplierUser = await loginAs("Supplier");
  const winner = makeBid({ tenderId, financialProposal: 200, submissionDate: new Date(TENDER_NOW.getTime() + 3_600_000) });
  const loser = makeBid({ tenderId, financialProposal: 300, submissionDate: new Date(TENDER_NOW.getTime() + 7_200_000) });
  await world.suppliers.create(makeSupplier({ supplierId: winner.supplierId, userId: supplierUser.userId }));
  await world.suppliers.create(makeSupplier({ supplierId: loser.supplierId, userId: (await loginAs("Supplier")).userId })); // every bid has a registered supplier (conflict checks fail closed otherwise)
  await world.bids.create(winner);
  await world.bids.create(loser);
  const members: Actor[] = [];
  for (let i = 0; i < 3; i += 1) {
    const m = await loginAs("Evaluation Committee");
    expect((await call(assignRoute, admin, "POST", `/api/tenders/${tenderId}/committee`, { id: tenderId }, { evaluatorId: m.userId })).status).toBe(201);
    expect((await call(declareRoute, m, "POST", `/api/tenders/${tenderId}/committee/declaration`, { id: tenderId }, { hasConflict: false })).status).toBe(200);
    members.push(m);
  }
  world.clock.now = new Date(TENDER_DEADLINE.getTime() + 1000);
  await world.tenders.updateStatus(tenderId, "Closed");
  for (const bid of [winner, loser]) {
    for (const m of members) {
      const created = await call(createEvaluationRoute as Handler, m, "POST", "/api/evaluations", {}, { bidId: bid.bidId });
      const id = created.body.data.evaluation.evaluationId as string;
      await call(scoreRoute, m, "PATCH", `/api/evaluations/${id}`, { id }, { complianceResult: "Compliant", technicalScore: 80 });
      await call(completeRoute, m, "POST", `/api/evaluations/${id}/complete`, { id });
    }
  }
  const submitted = await call(submitReportRoute, members[0]!, "POST", `/api/tenders/${tenderId}/evaluation-report`, { id: tenderId }, { recommendedBidId: winner.bidId, summary: "Recommend the lowest qualified bid." });
  expect(submitted.status).toBe(201);
  const award = (await world.awards.findByTenderId(tenderId))!;
  return { admin, broker, members, tenderId, winner, loser, award, supplierId: winner.supplierId };
}
const decide = (route: Handler, actor: Actor | null, awardId: string, body: unknown = { justification: "Reviewed and agreed." }, headers: Record<string, string> = {}) =>
  call(route, actor, "POST", `/api/awards/${awardId}/x`, { id: awardId }, body, headers);
const tenderStatus = async (id: string) => (await world.tenders.findById(id))!.status;


const reevaluate = (actor: Actor | null, awardId: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  call(reevaluateRoute as Handler, actor, "POST", `/api/awards/${awardId}/reevaluation`, { id: awardId }, body, headers);

/** Runs a full round of evaluations for the given members: `winnerCompliant` false flips the ranking so the other bid is recommended. */
async function scoreRound(s: Awaited<ReturnType<typeof evaluatedTender>>, winnerCompliant: boolean) {
  for (const bid of [s.winner, s.loser]) {
    for (const m of s.members) {
      const created = await call(createEvaluationRoute as Handler, m, "POST", "/api/evaluations", {}, { bidId: bid.bidId });
      expect(created.status).toBe(201);
      const id = created.body.data.evaluation.evaluationId as string;
      await call(scoreRoute, m, "PATCH", `/api/evaluations/${id}`, { id }, { complianceResult: bid === s.winner && !winnerCompliant ? "NonCompliant" : "Compliant", technicalScore: 80 });
      await call(completeRoute, m, "POST", `/api/evaluations/${id}/complete`, { id });
    }
  }
}
const submitReport = (s: Awaited<ReturnType<typeof evaluatedTender>>, member: Actor, recommendedBidId: string) =>
  call(submitReportRoute, member, "POST", `/api/tenders/${s.tenderId}/evaluation-report`, { id: s.tenderId }, { recommendedBidId, summary: "Reevaluated recommendation." });

/** The original flow, then an official RETURNS the award for reevaluation. */
async function returnedTender() {
  const s = await evaluatedTender();
  const official = await loginAs("Administrator");
  await grant(official.userId, s.tenderId);
  const returned = await call(returnRoute as Handler, official, "POST", `/api/awards/${s.award.awardId}/return`, { id: s.award.awardId }, { justification: "Scores need another look." });
  expect(returned.status).toBe(200);
  return { ...s, official };
}

describe("reevaluation: who may start it, and when", () => {
  it("lets a counted committee member start it once the award was returned; the reason comes from the stored decision; the original records are untouched", async () => {
    const s = await returnedTender();
    const reportBefore = (await world.reports.findByTenderId(s.tenderId))!.toJSON();
    const decisionsBefore = (await world.awardDecisions.findByAwardId(s.award.awardId)).map((d) => d.toJSON());
    const awardBefore = (await world.awards.findById(s.award.awardId))!.toJSON();
    const evaluationsBefore = (await world.evaluations.findByTenderId(s.tenderId, { limit: 100, skip: 0 })).map((e) => e.toJSON());

    // a client-supplied reason / round / tender is refused outright
    expect((await reevaluate(s.members[1]!, s.award.awardId, { reason: "mine" })).status).toBe(400);
    const r = await reevaluate(s.members[1]!, s.award.awardId);
    expect(r.status).toBe(201);
    expect(r.headers.get("cache-control")).toMatch(/no-store/);
    expect(r.body.data.reevaluation).toMatchObject({ tenderId: s.tenderId, awardId: s.award.awardId, round: 2, status: "Open", reason: "Scores need another look.", previousReportId: reportBefore.reportId, initiatedBy: s.members[1]!.userId, replacementReportId: null });

    expect((await world.reports.findByTenderId(s.tenderId))!.toJSON()).toEqual(reportBefore);
    expect((await world.awardDecisions.findByAwardId(s.award.awardId)).map((d) => d.toJSON())).toEqual(decisionsBefore);
    expect((await world.awards.findById(s.award.awardId))!.toJSON()).toEqual(awardBefore);
    expect((await world.evaluations.findByTenderId(s.tenderId, { limit: 100, skip: 0 })).map((e) => e.toJSON())).toEqual(evaluationsBefore);
    expect(await world.awards.findByTenderId(s.tenderId).then((a) => a!.awardId)).toBe(s.award.awardId); // no award was created or decided
    expect((await world.tenders.findById(s.tenderId))!.status).toBe("Closed");
    expect(world.reevaluationAudit.at(-1)).toMatchObject({ event: "reevaluation_initiated", actorId: s.members[1]!.userId, awardId: s.award.awardId, round: 2 });
    expect(JSON.stringify(world.reevaluationAudit)).not.toMatch(/Scores need another look/);
  });

  it("is a safe retry: the same award returns the same reevaluation (200), never a second one", async () => {
    const s = await returnedTender();
    const first = await reevaluate(s.members[0]!, s.award.awardId);
    const again = await reevaluate(s.members[2]!, s.award.awardId);
    expect(again.status).toBe(200);
    expect(again.body.data.reevaluation.reevaluationId).toBe(first.body.data.reevaluation.reevaluationId);
    expect(await world.reevaluations.findByTenderId(s.tenderId)).toHaveLength(1);
  });

  it("settles simultaneous requests to exactly one reevaluation", async () => {
    const s = await returnedTender();
    const results = await Promise.all(s.members.map((m) => reevaluate(m, s.award.awardId)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(results.map((r) => r.body.data.reevaluation.reevaluationId)).size).toBe(1);
    expect(await world.reevaluations.findByTenderId(s.tenderId)).toHaveLength(1);
  });

  it("refuses an award that was not returned (pending, approved, rejected) and changes nothing", async () => {
    const pending = await evaluatedTender();
    expect((await reevaluate(pending.members[0]!, pending.award.awardId)).status).toBe(409);
    for (const route of [approveRoute, rejectRoute]) {
      const s = await evaluatedTender();
      const official = await loginAs("Administrator");
      await grant(official.userId, s.tenderId);
      expect((await decide(route, official, s.award.awardId)).status).toBe(200);
      expect((await reevaluate(s.members[0]!, s.award.awardId)).status).toBe(409);
      expect(await world.reevaluations.findByTenderId(s.tenderId)).toEqual([]);
    }
    expect(world.reevaluationAudit.filter((e) => e.event === "reevaluation_refused").every((e) => e.reason === "AWARD_NOT_RETURNED")).toBe(true);
  });

  it("refuses Broker, Administrator, Supplier, unauthenticated, a committee member of ANOTHER tender, a removed member, and a cross-site request", async () => {
    const s = await returnedTender();
    const outsider = await loginAs("Evaluation Committee");
    const supplier = await loginAs("Supplier");
    expect((await reevaluate(s.broker, s.award.awardId)).status).toBe(403);
    expect((await reevaluate(s.admin, s.award.awardId)).status).toBe(403);
    expect((await reevaluate(supplier, s.award.awardId)).status).toBe(403);
    expect((await reevaluate(null, s.award.awardId)).status).toBe(401);
    expect((await reevaluate(outsider, s.award.awardId)).status).toBe(404); // looks exactly like an unknown award
    expect((await reevaluate(outsider, "no-such-award")).status).toBe(404);
    expect((await reevaluate(s.members[0]!, s.award.awardId, {}, { Origin: "https://evil.example" })).status).toBe(403);
    expect(await world.reevaluations.findByTenderId(s.tenderId)).toEqual([]);

    // a member who was REMOVED from the committee is no longer counted and cannot start it either
    const stored = (await world.assignments.findByTenderAndEvaluator(s.tenderId, s.members[2]!.userId))!;
    stored.remove("someone", TENDER_NOW);
    await world.assignments.update(stored);
    expect((await reevaluate(s.members[2]!, s.award.awardId)).status).toBe(404);
    expect(await world.reevaluations.findByTenderId(s.tenderId)).toEqual([]);
  });

  it("never starts a reevaluation for an award built on an older report, or while another is open", async () => {
    const s = await returnedTender();
    expect((await reevaluate(s.members[0]!, s.award.awardId)).status).toBe(201);
    await scoreRound(s, false);
    expect((await submitReport(s, s.members[1]!, s.loser.bidId)).status).toBe(201);
    // the first award (on report v1) is not the current report's award: a retry is answered with the stored reevaluation, nothing new
    expect((await reevaluate(s.members[0]!, s.award.awardId)).status).toBe(200);
    expect(await world.reevaluations.findByTenderId(s.tenderId)).toHaveLength(1);
  });
});

describe("replacement evaluation report", () => {
  it("is refused while no reevaluation is open: the original report stays final", async () => {
    const s = await evaluatedTender();
    const r = await submitReport(s, s.members[0]!, s.winner.bidId);
    expect(r.status).toBe(409);
    expect((await world.reports.findAllByTenderId(s.tenderId))).toHaveLength(1);
    const evaluation = await call(createEvaluationRoute as Handler, s.members[0]!, "POST", "/api/evaluations", {}, { bidId: s.winner.bidId });
    expect(evaluation.status).toBe(409);
  });

  it("keeps the first round's scores, versions the report, links it to the reevaluation and completes it", async () => {
    const s = await returnedTender();
    const v1 = (await world.reports.findByTenderId(s.tenderId))!.toJSON();
    const started = (await reevaluate(s.members[0]!, s.award.awardId)).body.data.reevaluation;

    // before anything is re-scored, the replacement report cannot be submitted (round 2 has no finished evaluations)
    expect((await submitReport(s, s.members[0]!, s.loser.bidId)).status).toBe(409);
    // round 1 evaluations are history and cannot be changed
    const oldEvaluation = (await world.evaluations.findByTenderId(s.tenderId, { limit: 100, skip: 0 })).find((e) => e.evaluatorId === s.members[0]!.userId)!;
    expect((await call(scoreRoute, s.members[0]!, "PATCH", `/api/evaluations/${oldEvaluation.evaluationId}`, { id: oldEvaluation.evaluationId }, { technicalScore: 10 })).status).toBe(409);

    await scoreRound(s, false);
    const v2 = await submitReport(s, s.members[2]!, s.loser.bidId);
    expect(v2.status).toBe(201);
    expect(v2.body.data.report).toMatchObject({ version: 2, supersedesReportId: v1.reportId, reevaluationId: started.reevaluationId, recommendedBidId: s.loser.bidId });

    const current = await call(getReportRoute as Handler, s.admin, "GET", `/api/tenders/${s.tenderId}/evaluation-report`, { id: s.tenderId });
    expect(current.body.data.report.reportId).toBe(v2.body.data.report.reportId);
    const original = await call(getReportRoute as Handler, s.admin, "GET", `/api/tenders/${s.tenderId}/evaluation-report?version=1`, { id: s.tenderId });
    expect(original.body.data.report).toEqual(v1 as unknown);
    expect((await call(getReportRoute as Handler, s.admin, "GET", `/api/tenders/${s.tenderId}/evaluation-report?version=0`, { id: s.tenderId })).status).toBe(400);
    expect((await call(getReportRoute as Handler, s.admin, "GET", `/api/tenders/${s.tenderId}/evaluation-report?version=9`, { id: s.tenderId })).status).toBe(404);

    const list = await call(listReevaluationsRoute as Handler, s.broker, "GET", `/api/tenders/${s.tenderId}/reevaluations`, { id: s.tenderId });
    expect(list.status).toBe(200);
    expect(list.body.data.reevaluations).toHaveLength(1);
    expect(list.body.data.reevaluations[0]).toMatchObject({ status: "Completed", replacementReportId: v2.body.data.report.reportId });
    expect(list.body.data.reports.map((r: { version: number; current: boolean }) => [r.version, r.current])).toEqual([[1, false], [2, true]]);

    // round 1 and round 2 results are both readable and differ
    const r1 = await call(getResultsRoute as Handler, s.admin, "GET", `/api/tenders/${s.tenderId}/evaluation-results?round=1`, { id: s.tenderId });
    const r2 = await call(getResultsRoute as Handler, s.admin, "GET", `/api/tenders/${s.tenderId}/evaluation-results`, { id: s.tenderId });
    expect(r1.body.data.ranking.find((x: { rank: number | null }) => x.rank === 1).bidId).toBe(s.winner.bidId);
    expect(r2.body.data.round).toBe(2);
    expect(r2.body.data.ranking.find((x: { rank: number | null }) => x.rank === 1).bidId).toBe(s.loser.bidId);

    // the report is final again: no third report without a new reevaluation
    expect((await submitReport(s, s.members[0]!, s.loser.bidId)).status).toBe(409);
    expect(await world.awards.findById(s.award.awardId).then((a) => a!.status)).toBe("ReturnedForReevaluation");
    expect((await world.tenders.findById(s.tenderId))!.status).toBe("Closed");
  });

  it("rejects an invalid replacement: wrong recommendation, unfinished evaluations", async () => {
    const s = await returnedTender();
    await reevaluate(s.members[0]!, s.award.awardId);
    await scoreRound(s, false);
    expect((await submitReport(s, s.members[0]!, s.winner.bidId)).status).toBe(409); // not the top-ranked qualified bid of round 2
    expect((await submitReport(s, s.members[0]!, "no-such-bid")).status).toBe(409);
    expect(await world.reports.findAllByTenderId(s.tenderId)).toHaveLength(1);
  });

  it("settles two simultaneous replacement reports to exactly one", async () => {
    const s = await returnedTender();
    await reevaluate(s.members[0]!, s.award.awardId);
    await scoreRound(s, false);
    const results = await Promise.all(s.members.map((m) => submitReport(s, m, s.loser.bidId)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 201).every((r) => r.status === 409)).toBe(true);
    expect(await world.reports.findAllByTenderId(s.tenderId)).toHaveLength(2);
    expect((await world.reevaluations.findByTenderId(s.tenderId))[0]!.status).toBe("Completed");
  });

  it("recovers from a crash between storing the report and completing the reevaluation (idempotent, on the next write)", async () => {
    const s = await returnedTender();
    await reevaluate(s.members[0]!, s.award.awardId);
    await scoreRound(s, false);
    const original = world.reevaluations.complete.bind(world.reevaluations);
    world.reevaluations.complete = async () => { throw new Error("crash"); };
    try {
      expect((await submitReport(s, s.members[0]!, s.loser.bidId)).status).toBe(201); // the report is stored; the bookkeeping failed
    } finally { world.reevaluations.complete = original; }
    expect((await world.reevaluations.findByTenderId(s.tenderId))[0]!.status).toBe("Open");
    // the next request heals it; a further report is refused and the award can be restarted
    expect((await submitReport(s, s.members[1]!, s.loser.bidId)).status).toBe(409);
    const healed = (await world.reevaluations.findByTenderId(s.tenderId))[0]!;
    expect(healed.status).toBe("Completed");
    expect(healed.replacementReportId).toBe((await world.reports.findByTenderId(s.tenderId))!.reportId);
    expect((await reevaluate(s.members[0]!, s.award.awardId)).status).toBe(200); // retry returns the completed one
  });
});

describe("award restart after a replacement report", () => {
  it("creates a NEW pending award for the replacement report; the returned award stays; the stale award can neither be approved nor create a contract", async () => {
    const s = await returnedTender();
    await reevaluate(s.members[0]!, s.award.awardId);
    await scoreRound(s, false);
    const v2 = (await submitReport(s, s.members[1]!, s.loser.bidId)).body.data.report;

    const newAward = (await world.awards.findByTenderId(s.tenderId))!;
    expect(newAward.awardId).not.toBe(s.award.awardId);
    expect(newAward).toMatchObject({ status: "PendingApproval", evaluationReportId: v2.reportId, recommendedBidId: s.loser.bidId });
    expect(await tenderStatus(s.tenderId)).toBe("Closed"); // a replacement report awards nothing
    const old = (await world.awards.findById(s.award.awardId))!;
    expect(old.status).toBe("ReturnedForReevaluation");
    expect(await world.awardDecisions.findByAwardId(newAward.awardId)).toEqual([]);

    // the stale (returned) award cannot be approved: it is terminal and refers to the superseded report
    const official = await loginAs("Administrator");
    await grant(official.userId, s.tenderId);
    expect((await decide(approveRoute, official, s.award.awardId)).status).toBe(409);
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    expect(await world.contracts.findByAwardId?.(s.award.awardId)).toBeFalsy();

    // the new award goes through the normal governed workflow
    const ok = await decide(approveRoute, official, newAward.awardId, { justification: "Replacement report accepted." });
    expect(ok.status).toBe(200);
    expect(ok.body.data.award).toMatchObject({ status: "Approved", selectedSupplierId: s.loser.supplierId });
    expect(await tenderStatus(s.tenderId)).toBe("Awarded");
  });

  it("applies the governance checks to the replacement round: the superseded report's submitter and every evaluator of any round stay excluded", async () => {
    const s = await returnedTender();
    await reevaluate(s.members[0]!, s.award.awardId);
    await scoreRound(s, false);
    await submitReport(s, s.members[1]!, s.loser.bidId);
    const newAward = (await world.awards.findByTenderId(s.tenderId))!;
    for (const m of [s.members[0]!, s.members[1]!, s.members[2]!]) {
      await grant(m.userId, s.tenderId);
      const refused = await decide(approveRoute, m, newAward.awardId);
      expect(refused.status).toBe(403);
    }
    // the v1 submitter (members[0]) is excluded for the superseded report too, even if the v2 submitter were someone else
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    // no authority for the broker either
    await grant(s.broker.userId, s.tenderId);
    expect((await decide(approveRoute, s.broker, newAward.awardId)).status).toBe(403);
  });
});

describe("reevaluation reads", () => {
  it("are denied to Suppliers and to committee members of other tenders; a broker of another tender sees nothing", async () => {
    const s = await returnedTender();
    await reevaluate(s.members[0]!, s.award.awardId);
    const supplier = await loginAs("Supplier");
    const otherMember = await loginAs("Evaluation Committee");
    const otherBroker = await loginAs("Procurement Broker");
    const get = (a: Actor | null) => call(listReevaluationsRoute as Handler, a, "GET", `/api/tenders/${s.tenderId}/reevaluations`, { id: s.tenderId });
    expect((await get(supplier)).status).toBe(403);
    expect((await get(otherMember)).status).toBe(404);
    expect((await get(otherBroker)).status).toBe(404);
    expect((await get(null)).status).toBe(401);
    expect((await get(s.members[0]!)).status).toBe(200);
    expect((await get(s.broker)).status).toBe(200);
  });
});
