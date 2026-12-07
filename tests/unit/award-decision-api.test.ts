import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as approveRoute } from "@/app/api/awards/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/awards/[id]/reject/route";
import { POST as returnRoute } from "@/app/api/awards/[id]/return/route";
import { GET as getAwardRoute } from "@/app/api/awards/[id]/route";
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
async function evaluatedTender() {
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

describe("award approval workflow (end to end, in-memory doubles)", () => {
  it("prepares the award internally when the report is submitted, then a Stage 6A official approves and ONLY then the tender is Awarded", async () => {
    const s = await evaluatedTender();
    expect(s.award).toMatchObject({ status: "PendingApproval", recommendedBidId: s.winner.bidId, selectedSupplierId: s.supplierId, createdBy: "system:award-preparation" });
    expect(await tenderStatus(s.tenderId)).toBe("Closed"); // preparing an award does not award the tender

    const official = await loginAs("Administrator"); // a role holds NO authority by itself ...
    expect((await decide(approveRoute, official, s.award.awardId)).status).toBe(403);
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    await grant(official.userId, s.tenderId); // ... only an explicit Stage 6A assignment does
    const ok = await decide(approveRoute, official, s.award.awardId, { justification: "All criteria met." });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toMatch(/no-store/);
    expect(ok.body.data).toMatchObject({ tenderAwarded: true, award: { status: "Approved" }, decision: { decision: "Approved", decidedBy: official.userId, justification: "All criteria met." } });
    expect(await tenderStatus(s.tenderId)).toBe("Awarded");

    const read = await call(getAwardRoute as Handler, s.admin, "GET", `/api/awards/${s.award.awardId}`, { id: s.award.awardId });
    expect(read.status).toBe(200);
    expect(read.body.data.award.decisions).toHaveLength(1);
    expect(read.body.data.award.decisions[0]).toMatchObject({ decision: "Approved", decidedBy: official.userId });
    expect((await decide(approveRoute, official, s.award.awardId)).status).toBe(409); // never decided twice
    expect((await decide(rejectRoute, official, s.award.awardId)).status).toBe(409);
  });

  it("rejection and return record the decision and leave the tender Closed", async () => {
    for (const [route, status] of [[rejectRoute, "Rejected"], [returnRoute, "ReturnedForReevaluation"]] as const) {
      const s = await evaluatedTender();
      const official = await loginAs("Administrator");
      await grant(official.userId, s.tenderId);
      const r = await decide(route, official, s.award.awardId, { justification: "Scores need review." });
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ tenderAwarded: false, award: { status }, decision: { decision: status } });
      expect(await tenderStatus(s.tenderId)).toBe("Closed");
    }
  });

  it("refuses the tender's Broker and every committee member who took part, even with a valid authority; an unrelated committee member may decide", async () => {
    const s = await evaluatedTender();
    for (const participant of [s.broker, ...s.members]) {
      await grant(participant.userId, s.tenderId);
      const r = await decide(approveRoute, participant, s.award.awardId);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("AWARD_DECISION_NOT_PERMITTED");
    }
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    const unrelated = await loginAs("Evaluation Committee");
    await grant(unrelated.userId, s.tenderId);
    expect((await decide(approveRoute, unrelated, s.award.awardId)).status).toBe(200);
    expect(await tenderStatus(s.tenderId)).toBe("Awarded");
  });

  it("refuses Suppliers, unauthenticated callers, a foreign origin and wrong authority scope with safe errors that leak no bid or supplier data", async () => {
    const s = await evaluatedTender();
    const supplier = await loginAs("Supplier");
    const official = await loginAs("Administrator");
    const other = await evaluatedTender();
    await grant(official.userId, other.tenderId); // authority for ANOTHER tender
    await grant(supplier.userId, s.tenderId);
    const unauthenticated = await decide(approveRoute, null, s.award.awardId);
    expect(unauthenticated.status).toBe(401);
    expect((await decide(approveRoute, official, s.award.awardId, undefined, { Origin: "https://evil.example" })).status).toBe(403);
    for (const actor of [supplier, official]) {
      const r = await decide(approveRoute, actor, s.award.awardId);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("AWARD_AUTHORITY_DENIED");
      expect(r.raw).not.toContain(s.winner.bidId);
      expect(r.raw).not.toContain(s.supplierId);
      expect(r.raw).not.toMatch(/stack|mongo/i);
    }
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
  });

  it("the set of participants cannot change once a report (and so an award) exists: no new committee member can be added to dodge the exclusion", async () => {
    const s = await evaluatedTender();
    const late = await loginAs("Evaluation Committee");
    const r = await call(assignRoute, s.admin, "POST", `/api/tenders/${s.tenderId}/committee`, { id: s.tenderId }, { evaluatorId: late.userId });
    expect(r.status).toBe(409);
  });

  it("validates the body: a justification is required, and no decision-maker, bid, supplier, tender or status can be supplied", async () => {
    const s = await evaluatedTender();
    const official = await loginAs("Administrator");
    await grant(official.userId, s.tenderId);
    for (const body of [{}, { justification: "" }, { justification: "   " }, { justification: 5 }, { justification: "x".repeat(2001) }, { justification: "ok", decidedBy: "someone" }, { justification: "ok", recommendedBidId: s.loser.bidId }, { justification: "ok", supplierId: "s" }, { justification: "ok", status: "Approved" }]) {
      const r = await decide(approveRoute, official, s.award.awardId, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect((await decide(approveRoute, official, s.award.awardId, "not json")).status).toBe(400);
    expect((await decide(approveRoute, official, "no-such-award")).status).toBe(404);
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
  });

  it("is blocked when the tender is no longer Closed", async () => {
    const s = await evaluatedTender();
    const official = await loginAs("Administrator");
    await grant(official.userId, s.tenderId);
    await world.tenders.updateStatus(s.tenderId, "Awarded"); // simulates another path having changed it
    expect((await decide(approveRoute, official, s.award.awardId)).status).toBe(409);
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
  });

  it("reports an interrupted approval as a server error and keeps the tender Closed", async () => {
    const s = await evaluatedTender();
    const official = await loginAs("Administrator");
    await grant(official.userId, s.tenderId);
    world.awardDecisions.failAt = "tenderUpdate";
    const r = await decide(approveRoute, official, s.award.awardId);
    world.awardDecisions.failAt = null;
    expect(r.status).toBe(500);
    expect(r.body.error.code).toBe("INTERNAL_ERROR"); // 5xx details are never sent to the client ...
    expect(world.loggedErrors.at(-1)).toMatchObject({ code: "AWARD_APPROVAL_INCOMPLETE" }); // ... but are logged
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
  });

  it("AI analysis cannot approve, reject or award: the AI use case and service have no access to awards or decisions", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["src/usecases/ai/AIDecisionSupportUseCase.ts", "src/interfaces/services/AIServiceInterface.ts"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/usecases\/award|Award(Repository|Decision|Approval)|\.updateStatus\(|\.record\(/);
    }
  });
});
