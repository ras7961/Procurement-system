import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as completeRoute } from "@/app/api/evaluations/[id]/complete/route";
import { GET as getEvaluationRoute, PATCH as scoreRoute } from "@/app/api/evaluations/[id]/route";
import { GET as listEvaluationsRoute, POST as createEvaluationRoute } from "@/app/api/evaluations/route";
import { DELETE as removeMemberRoute } from "@/app/api/tenders/[id]/committee/[evaluatorId]/route";
import { POST as declareRoute } from "@/app/api/tenders/[id]/committee/declaration/route";
import { GET as listCommitteeRoute, POST as assignRoute } from "@/app/api/tenders/[id]/committee/route";
import { GET as getReportRoute, POST as submitReportRoute } from "@/app/api/tenders/[id]/evaluation-report/route";
import { GET as progressRoute } from "@/app/api/tenders/[id]/committee-progress/route";
import { GET as collectiveRoute } from "@/app/api/tenders/[id]/collective-evaluation/route";
import { GET as listDeliberationsRoute, POST as deliberateRoute } from "@/app/api/tenders/[id]/deliberations/route";
import { GET as resultsRoute } from "@/app/api/tenders/[id]/evaluation-results/route";
import { GET as getSetupRoute, PUT as putSetupRoute } from "@/app/api/tenders/[id]/evaluation-setup/route";
import { GET as getBidRoute } from "@/app/api/bids/[id]/route";
import { User } from "@/entities/User";
import { generateId } from "@/shared/utilities/uuid";
import { makeBid, makeTender, TENDER_DEADLINE, TENDER_NOW } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type World = Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
type Handler = (request: Request, context: never) => Promise<Response>;
interface Sent {
  status: number;
  raw: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}
interface Actor {
  cookie: string;
  userId: string;
}

const PASSWORD = "correct horse battery";
let world: World;
let counter = 0;
beforeAll(async () => {
  world = await createInMemoryEvaluationApiWorld();
});
afterAll(() => world.dispose());

async function call(handler: Handler, actor: Actor | null, method: string, path: string, params: Record<string, string> = {}, body?: unknown): Promise<Sent> {
  const request = new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers: { Origin: APP_ORIGIN, ...(actor ? { Cookie: actor.cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handler(request, { params: Promise.resolve(params) } as never);
  const raw = await response.text();
  return { status: response.status, raw, body: JSON.parse(raw) };
}
async function loginAs(roleName: RoleName): Promise<Actor> {
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(
    User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }),
  );
  const response = await (await import("@/app/api/auth/login/route")).POST(
    new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }),
  );
  return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}

const assign = (admin: Actor, tenderId: string, evaluatorId: string) => call(assignRoute, admin, "POST", `/api/tenders/${tenderId}/committee`, { id: tenderId }, { evaluatorId });
const declare = (member: Actor, tenderId: string, hasConflict = false, details?: string) =>
  call(declareRoute, member, "POST", `/api/tenders/${tenderId}/committee/declaration`, { id: tenderId }, { hasConflict, ...(details ? { details } : {}) });
const setSetup = (actor: Actor, tenderId: string, body: unknown) => call(putSetupRoute, actor, "PUT", `/api/tenders/${tenderId}/evaluation-setup`, { id: tenderId }, body);
const goodsSetup = { procurementType: "Goods", minimumTechnicalScore: 60 };
const consultancySetup = { procurementType: "Consultancy", technicalWeight: 80, financialWeight: 20 };

interface Scenario {
  admin: Actor;
  broker: Actor;
  members: Actor[];
  tenderId: string;
  bidIds: string[];
}
/** Draft→Published tender with methodology set, `prices.length` bids submitted after it, 3 declared members; the tender is left Published. */
async function scenario(setup: unknown, prices: number[], memberCount = 3): Promise<Scenario> {
  const admin = await loginAs("Administrator");
  const broker = await loginAs("Procurement Broker");
  const tender = makeTender({ brokerId: broker.userId });
  tender.publish(TENDER_NOW);
  await world.tenders.create(tender);
  world.clock.now = TENDER_NOW;
  expect((await setSetup(broker, tender.tenderId, setup)).status).toBe(200);
  const bidIds: string[] = [];
  for (const [i, price] of prices.entries()) {
    const bid = makeBid({ tenderId: tender.tenderId, financialProposal: price, submissionDate: new Date(TENDER_NOW.getTime() + (i + 1) * 3_600_000) });
    await world.bids.create(bid);
    bidIds.push(bid.bidId);
  }
  const members: Actor[] = [];
  for (let i = 0; i < memberCount; i += 1) {
    const member = await loginAs("Evaluation Committee");
    expect((await assign(admin, tender.tenderId, member.userId)).status).toBe(201);
    expect((await declare(member, tender.tenderId)).status).toBe(200);
    members.push(member);
  }
  return { admin, broker, members, tenderId: tender.tenderId, bidIds };
}
async function closeTender(tenderId: string) {
  world.clock.now = new Date(TENDER_DEADLINE.getTime() + 1000);
  await world.tenders.updateStatus(tenderId, "Closed");
}
/** Each member creates, scores and completes one evaluation for the bid. */
async function evaluateBid(s: Scenario, bidId: string, scores: { technicalScore: number; financialScore?: number; complianceResult?: string }, who = s.members) {
  for (const member of who) {
    const created = await call(createEvaluationRoute as Handler, member, "POST", "/api/evaluations", {}, { bidId });
    expect(created.status).toBe(201);
    const id = created.body.data.evaluation.evaluationId as string;
    expect((await call(scoreRoute, member, "PATCH", `/api/evaluations/${id}`, { id }, { complianceResult: "Compliant", ...scores })).status).toBe(200);
    expect((await call(completeRoute, member, "POST", `/api/evaluations/${id}/complete`, { id })).status).toBe(200);
  }
}
const results = (actor: Actor, tenderId: string) => call(resultsRoute, actor, "GET", `/api/tenders/${tenderId}/evaluation-results`, { id: tenderId });
const report = (actor: Actor, tenderId: string, body: unknown) => call(submitReportRoute, actor, "POST", `/api/tenders/${tenderId}/evaluation-report`, { id: tenderId }, body);

describe("committee assignment (Administrator, at least three, tender-specific)", () => {
  it("only the Administrator assigns; only active Evaluation Committee users; duplicates refused; history kept on removal", async () => {
    const admin = await loginAs("Administrator");
    const broker = await loginAs("Procurement Broker");
    const tender = makeTender({ brokerId: broker.userId });
    await world.tenders.create(tender);
    const t = tender.tenderId;
    const member = await loginAs("Evaluation Committee");
    expect((await assign(broker, t, member.userId)).status).toBe(403);
    expect((await assign(member, t, member.userId)).status).toBe(403);
    const supplier = await loginAs("Supplier");
    expect((await assign(admin, t, supplier.userId)).status).toBe(400);
    expect((await assign(admin, t, (await loginAs("Procurement Broker")).userId)).status).toBe(400);
    expect((await assign(admin, t, "no-such-user")).status).toBeGreaterThanOrEqual(400);
    expect((await assign(admin, t, member.userId)).status).toBe(201);
    expect((await assign(admin, t, member.userId)).status).toBe(409);
    expect((await call(assignRoute, admin, "POST", `/api/tenders/${t}/committee`, { id: t }, { evaluatorId: member.userId, status: "Active", role: "Administrator" })).status).toBe(400);
    expect((await call(assignRoute, null, "POST", `/api/tenders/${t}/committee`, { id: t }, { evaluatorId: member.userId })).status).toBe(401);

    const removed = await call(removeMemberRoute, admin, "DELETE", `/api/tenders/${t}/committee/${member.userId}`, { id: t, evaluatorId: member.userId });
    expect(removed.status).toBe(200);
    const listed = await call(listCommitteeRoute, admin, "GET", `/api/tenders/${t}/committee`, { id: t });
    expect(listed.body.data.assignments).toHaveLength(1);
    expect(listed.body.data.assignments[0]).toMatchObject({ status: "Removed", removedBy: admin.userId });
    expect(listed.body.data.countedMembers).toBe(0);
    expect((await assign(admin, t, member.userId)).status).toBe(409);
  });

  it("assignment is refused once the tender is Awarded or Cancelled", async () => {
    const admin = await loginAs("Administrator");
    const tender = makeTender();
    await world.tenders.create(tender);
    await world.tenders.updateStatus(tender.tenderId, "Cancelled");
    const member = await loginAs("Evaluation Committee");
    expect((await assign(admin, tender.tenderId, member.userId)).status).toBe(409);
  });

  it("conflict-of-interest: a member declares once, for themselves; a member with a conflict is not counted", async () => {
    const s = await scenario(goodsSetup, [100], 3);
    const extra = await loginAs("Evaluation Committee");
    expect((await assign(s.admin, s.tenderId, extra.userId)).status).toBe(201);
    expect((await declare(extra, s.tenderId, true)).status).toBe(400); // details required
    expect((await declare(extra, s.tenderId, true, "Brother owns a bidder")).status).toBe(200);
    expect((await declare(extra, s.tenderId, false)).status).toBe(400); // already declared
    expect((await declare(await loginAs("Evaluation Committee"), s.tenderId)).status).toBeGreaterThanOrEqual(403); // not assigned
    expect((await declare(s.admin, s.tenderId)).status).toBe(403);
    const listed = await call(listCommitteeRoute, s.admin, "GET", `/api/tenders/${s.tenderId}/committee`, { id: s.tenderId });
    expect(listed.body.data).toMatchObject({ countedMembers: 3, requiredMembers: 3 });
  });
});

describe("evaluation methodology (set before bids, immutable afterwards)", () => {
  it("Goods needs a minimum technical score; Consultancy needs weights totalling 100; no 70/30 default", async () => {
    const broker = await loginAs("Procurement Broker");
    const tender = makeTender({ brokerId: broker.userId });
    await world.tenders.create(tender);
    const t = tender.tenderId;
    for (const bad of [{ procurementType: "Goods" }, { procurementType: "Consultancy" }, { procurementType: "Consultancy", technicalWeight: 70, financialWeight: 20 }, { procurementType: "Goods", minimumTechnicalScore: 60, technicalWeight: 70, financialWeight: 30 }, { procurementType: "Works", minimumTechnicalScore: 120 }, { procurementType: "Goods", minimumTechnicalScore: 60, method: "LifeCycleCosting" }]) {
      expect((await setSetup(broker, t, bad)).status).toBe(400);
    }
    const ok = await setSetup(broker, t, consultancySetup);
    expect(ok.status).toBe(200);
    expect(ok.body.data.methodology).toMatchObject({ method: "WeightedTechnicalFinancial", technicalWeight: 80, financialWeight: 20 });
    expect((await setSetup(broker, t, { procurementType: "Works", minimumTechnicalScore: 70 })).body.data.methodology.method).toBe("LowestEvaluatedPrice");
  });

  it("is allowed for Administrator and the owning Broker only; committee and suppliers cannot set it", async () => {
    const owner = await loginAs("Procurement Broker");
    const tender = makeTender({ brokerId: owner.userId });
    await world.tenders.create(tender);
    const t = tender.tenderId;
    expect((await setSetup(await loginAs("Procurement Broker"), t, goodsSetup)).status).toBe(404);
    expect((await setSetup(await loginAs("Evaluation Committee"), t, goodsSetup)).status).toBe(403);
    expect((await setSetup(await loginAs("Supplier"), t, goodsSetup)).status).toBe(403);
    expect((await setSetup(await loginAs("Administrator"), t, goodsSetup)).status).toBe(200);
    expect((await call(getSetupRoute, await loginAs("Supplier"), "GET", `/api/tenders/${t}/evaluation-setup`, { id: t })).status).toBe(403);
    expect((await call(getSetupRoute, owner, "GET", `/api/tenders/${t}/evaluation-setup`, { id: t })).status).toBe(200);
  });

  it("cannot be changed after bids exist or once the tender is Closed", async () => {
    const s = await scenario(goodsSetup, [100]);
    expect((await setSetup(s.broker, s.tenderId, { procurementType: "Works", minimumTechnicalScore: 10 })).status).toBe(409);
    await closeTender(s.tenderId);
    expect((await setSetup(s.admin, s.tenderId, goodsSetup)).status).toBe(409);
  });
});

describe("goods and works: minimum technical qualification, then lowest evaluated price", () => {
  it("ranks the cheapest qualified bid first, and never a cheaper bid below the minimum", async () => {
    const s = await scenario(goodsSetup, [900, 700, 500]);
    await closeTender(s.tenderId);
    await evaluateBid(s, s.bidIds[0]!, { technicalScore: 80 });
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 70 });
    await evaluateBid(s, s.bidIds[2]!, { technicalScore: 40 });
    const rows = (await results(s.admin, s.tenderId)).body.data.ranking as Array<{ bidId: string; rank: number | null; qualified: boolean }>;
    expect(rows.find((r) => r.bidId === s.bidIds[1])?.rank).toBe(1);
    expect(rows.find((r) => r.bidId === s.bidIds[0])?.rank).toBe(2);
    expect(rows.find((r) => r.bidId === s.bidIds[2])).toMatchObject({ rank: null, qualified: false });

    expect((await report(s.members[0]!, s.tenderId, { recommendedBidId: s.bidIds[2], summary: "cheapest" })).status).toBe(409);
    expect((await report(s.members[0]!, s.tenderId, { recommendedBidId: s.bidIds[1], summary: "Lowest evaluated price among qualified bids." })).status).toBe(201);
  });
});

describe("consultancy: weighted technical and financial scores from the tender's weights", () => {
  it("ranks by the highest weighted total", async () => {
    const s = await scenario(consultancySetup, [100, 100]);
    await closeTender(s.tenderId);
    await evaluateBid(s, s.bidIds[0]!, { technicalScore: 90, financialScore: 50 }); // 82
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 70, financialScore: 100 }); // 76
    const rows = (await results(s.broker, s.tenderId)).body.data.ranking as Array<{ bidId: string; rank: number; meanTotalScore: number }>;
    expect(rows.map((r) => [r.bidId, r.rank, r.meanTotalScore])).toEqual([[s.bidIds[0], 1, 82], [s.bidIds[1], 2, 76]]);
  });

  it("an evaluation without a financial score cannot be completed", async () => {
    const s = await scenario(consultancySetup, [100]);
    await closeTender(s.tenderId);
    const member = s.members[0]!;
    const created = await call(createEvaluationRoute as Handler, member, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] });
    const id = created.body.data.evaluation.evaluationId as string;
    await call(scoreRoute, member, "PATCH", `/api/evaluations/${id}`, { id }, { technicalScore: 80, complianceResult: "Compliant" });
    expect((await call(completeRoute, member, "POST", `/api/evaluations/${id}/complete`, { id })).status).toBe(409);
  });
});

describe("evaluation write rules", () => {
  it("requires a Closed tender, at least three counted members and an unchanged methodology", async () => {
    const early = await scenario(goodsSetup, [100]);
    expect((await call(createEvaluationRoute as Handler, early.members[0]!, "POST", "/api/evaluations", {}, { bidId: early.bidIds[0] })).status).toBe(409); // still Published

    const small = await scenario(goodsSetup, [100], 2);
    await closeTender(small.tenderId);
    expect((await call(createEvaluationRoute as Handler, small.members[0]!, "POST", "/api/evaluations", {}, { bidId: small.bidIds[0] })).status).toBe(409);

    const conflicted = await scenario(goodsSetup, [100], 3);
    const extra = await loginAs("Evaluation Committee");
    await assign(conflicted.admin, conflicted.tenderId, extra.userId);
    await declare(extra, conflicted.tenderId, true, "Related to a bidder");
    await call(removeMemberRoute, conflicted.admin, "DELETE", `/api/tenders/${conflicted.tenderId}/committee/${conflicted.members[0]!.userId}`, { id: conflicted.tenderId, evaluatorId: conflicted.members[0]!.userId });
    await closeTender(conflicted.tenderId);
    expect((await call(createEvaluationRoute as Handler, conflicted.members[1]!, "POST", "/api/evaluations", {}, { bidId: conflicted.bidIds[0] })).status).toBe(409); // only 2 counted left
    expect((await call(createEvaluationRoute as Handler, extra, "POST", "/api/evaluations", {}, { bidId: conflicted.bidIds[0] })).status).toBe(403); // conflicted member
  });

  it("is committee-only: Administrator, Broker and Supplier cannot create or score; unassigned members are refused", async () => {
    const s = await scenario(goodsSetup, [100]);
    await closeTender(s.tenderId);
    for (const actor of [s.admin, s.broker, await loginAs("Supplier")]) {
      expect((await call(createEvaluationRoute as Handler, actor, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] })).status).toBe(403);
    }
    expect((await call(createEvaluationRoute as Handler, await loginAs("Evaluation Committee"), "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] })).status).toBeGreaterThanOrEqual(403);
    expect((await call(createEvaluationRoute as Handler, null, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] })).status).toBe(401);
  });

  it("a member evaluates a bid once, only edits their own evaluation, and cannot edit after completing; protected fields are rejected", async () => {
    const s = await scenario(goodsSetup, [100]);
    await closeTender(s.tenderId);
    const [a, b] = [s.members[0]!, s.members[1]!];
    const created = await call(createEvaluationRoute as Handler, a, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] });
    const id = created.body.data.evaluation.evaluationId as string;
    expect((await call(createEvaluationRoute as Handler, a, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] })).status).toBe(409);
    expect((await call(scoreRoute, b, "PATCH", `/api/evaluations/${id}`, { id }, { technicalScore: 1 })).status).toBe(404);
    expect((await call(getEvaluationRoute, b, "GET", `/api/evaluations/${id}`, { id })).status).toBe(404);
    for (const bad of [{ technicalScore: 101 }, { technicalScore: -1 }, { technicalScore: "high" }, { evaluatorId: b.userId }, { totalScore: 100 }, { status: "Completed" }, { methodology: "WeightedTechnicalFinancial" }, {}]) {
      expect((await call(scoreRoute, a, "PATCH", `/api/evaluations/${id}`, { id }, bad)).status).toBe(400);
    }
    expect((await call(scoreRoute, s.admin, "PATCH", `/api/evaluations/${id}`, { id }, { technicalScore: 90 })).status).toBe(403);
    expect((await call(scoreRoute, s.broker, "PATCH", `/api/evaluations/${id}`, { id }, { technicalScore: 90 })).status).toBe(403);
    await call(scoreRoute, a, "PATCH", `/api/evaluations/${id}`, { id }, { technicalScore: 80, complianceResult: "Compliant" });
    expect((await call(completeRoute, a, "POST", `/api/evaluations/${id}/complete`, { id })).status).toBe(200);
    expect((await call(scoreRoute, a, "PATCH", `/api/evaluations/${id}`, { id }, { technicalScore: 10 })).status).toBe(409);
  });

  it("refuses evaluation when the methodology was changed after a bid was submitted", async () => {
    const s = await scenario(goodsSetup, [100]);
    const setup = (await world.setups.findByTenderId(s.tenderId))!;
    await world.setups.save((await import("@/entities/EvaluationSetup")).EvaluationSetup.restore({ ...setup.toJSON(), minimumTechnicalScore: 1, updatedAt: new Date(TENDER_NOW.getTime() + 10 * 3_600_000) }));
    await closeTender(s.tenderId);
    expect((await call(createEvaluationRoute as Handler, s.members[0]!, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] })).status).toBe(409);
  });

  it("a withdrawn bid is never evaluated, ranked or recommended", async () => {
    const s = await scenario(goodsSetup, [100, 200]);
    const withdrawn = (await world.bids.findById(s.bidIds[0]!))!;
    withdrawn.withdraw();
    await world.bids.updateStatus(withdrawn.bidId, "Withdrawn");
    await closeTender(s.tenderId);
    expect((await call(createEvaluationRoute as Handler, s.members[0]!, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] })).status).toBe(409);
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 80 });
    const rows = (await results(s.admin, s.tenderId)).body.data.ranking as Array<{ bidId: string }>;
    expect(rows.map((r) => r.bidId)).toEqual([s.bidIds[1]]);
  });
});

describe("committee access to bids", () => {
  it("an assigned, declared member reads bids only after closing and never withdrawn ones; unassigned committee users cannot", async () => {
    const s = await scenario(goodsSetup, [100, 200]);
    const withdrawn = (await world.bids.findById(s.bidIds[1]!))!;
    withdrawn.withdraw();
    await world.bids.updateStatus(withdrawn.bidId, "Withdrawn");
    const read = (actor: Actor, id: string) => call(getBidRoute, actor, "GET", `/api/bids/${id}`, { id });
    expect((await read(s.members[0]!, s.bidIds[0]!)).status).toBeGreaterThanOrEqual(403); // sealed while Published
    await closeTender(s.tenderId);
    expect((await read(s.members[0]!, s.bidIds[0]!)).status).toBe(200);
    expect((await read(s.members[0]!, s.bidIds[1]!)).status).toBeGreaterThanOrEqual(403);
    expect((await read(await loginAs("Evaluation Committee"), s.bidIds[0]!)).status).toBeGreaterThanOrEqual(403);
  });
});

describe("evaluation report and recommendation (no award here)", () => {
  it("requires every eligible bid fully evaluated; recommendation must be the top-ranked qualified bid; one report; evaluations freeze", async () => {
    const s = await scenario(goodsSetup, [300, 200]);
    await closeTender(s.tenderId);
    await evaluateBid(s, s.bidIds[0]!, { technicalScore: 80 });
    expect((await report(s.members[0]!, s.tenderId, { recommendedBidId: s.bidIds[0], summary: "incomplete" })).status).toBe(409);
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 80 });
    expect((await report(s.members[0]!, s.tenderId, { recommendedBidId: s.bidIds[0], summary: "not the lowest" })).status).toBe(409);
    expect((await report(s.members[0]!, s.tenderId, { recommendedBidId: s.bidIds[1], summary: "" })).status).toBe(400);
    for (const actor of [s.admin, s.broker, await loginAs("Supplier")]) expect((await report(actor, s.tenderId, { recommendedBidId: s.bidIds[1], summary: "x" })).status).toBe(403);
    const ok = await report(s.members[1]!, s.tenderId, { recommendedBidId: s.bidIds[1], summary: "Recommend the lowest qualified bid." });
    expect(ok.status).toBe(201);
    expect(ok.body.data.report).toMatchObject({ recommendedBidId: s.bidIds[1], status: "Submitted", submittedBy: s.members[1]!.userId });
    expect((await report(s.members[2]!, s.tenderId, { recommendedBidId: s.bidIds[1], summary: "again" })).status).toBe(409);
    expect((await call(getReportRoute, s.admin, "GET", `/api/tenders/${s.tenderId}/evaluation-report`, { id: s.tenderId })).status).toBe(200);
    expect((await call(getReportRoute, await loginAs("Supplier"), "GET", `/api/tenders/${s.tenderId}/evaluation-report`, { id: s.tenderId })).status).toBe(403);
    expect((await call(createEvaluationRoute as Handler, s.members[0]!, "POST", "/api/evaluations", {}, { bidId: s.bidIds[1] })).status).toBe(409);
    expect((await call(removeMemberRoute, s.admin, "DELETE", `/api/tenders/${s.tenderId}/committee/${s.members[0]!.userId}`, { id: s.tenderId, evaluatorId: s.members[0]!.userId })).status).toBe(409);
    expect((await world.tenders.findById(s.tenderId))?.status).toBe("Closed"); // the report does not award
  });

  it("a tie cannot be recommended; when no bid qualifies the recommendation must be null", async () => {
    const tie = await scenario(goodsSetup, [200, 200]);
    await closeTender(tie.tenderId);
    await evaluateBid(tie, tie.bidIds[0]!, { technicalScore: 80 });
    await evaluateBid(tie, tie.bidIds[1]!, { technicalScore: 80 });
    expect((await report(tie.members[0]!, tie.tenderId, { recommendedBidId: tie.bidIds[0], summary: "tie" })).status).toBe(409);

    const none = await scenario(goodsSetup, [200]);
    await closeTender(none.tenderId);
    await evaluateBid(none, none.bidIds[0]!, { technicalScore: 10 });
    expect((await report(none.members[0]!, none.tenderId, { recommendedBidId: none.bidIds[0], summary: "x" })).status).toBe(409);
    expect((await report(none.members[0]!, none.tenderId, { recommendedBidId: null, summary: "No bid met the minimum technical score." })).status).toBe(201);
  });

  it("results and evaluations are sealed until the tender is Closed, and hidden from other brokers and suppliers", async () => {
    const s = await scenario(goodsSetup, [100]);
    expect((await results(s.admin, s.tenderId)).status).toBe(409);
    await closeTender(s.tenderId);
    expect((await results(s.admin, s.tenderId)).status).toBe(200);
    expect((await results(await loginAs("Procurement Broker"), s.tenderId)).status).toBe(404);
    expect((await results(await loginAs("Supplier"), s.tenderId)).status).toBe(403);
    expect((await results(await loginAs("Evaluation Committee"), s.tenderId)).status).toBeGreaterThanOrEqual(403);
    const listed = await call(listEvaluationsRoute as Handler, s.admin, "GET", `/api/evaluations?tenderId=${s.tenderId}`, {});
    expect(listed.status).toBe(200);
  });

  it("exposes no approve, reject, re-evaluate or award route", async () => {
    const { glob } = await import("node:fs/promises");
    const files: string[] = [];
    for await (const f of glob("src/app/api/**/route.ts")) files.push(f);
    // Stage 6B compatibility: the two READ-ONLY award routes (GET /api/awards, /api/awards/[id]) are the only allowed exception;
    // they must export no write method. Every other approve/award/endorse/reject/re-evaluate route stays banned.
    const readOnlyAwardRoutes = ["src/app/api/awards/route.ts", "src/app/api/awards/[id]/route.ts"];
    // Stage 6C compatibility: exactly three POST-only human decision routes are added (tested in award-decision-api.test.ts).
    const decisionRoutes = ["approve", "reject", "return"].map((a) => `src/app/api/awards/[id]/${a}/route.ts`);
    // Stage 6F compatibility: the committee's reevaluation START (POST) and the reevaluation list (GET). Neither awards, approves or rejects.
    const reevaluationRoutes = ["src/app/api/awards/[id]/reevaluation/route.ts", "src/app/api/tenders/[id]/reevaluations/route.ts"];
    // Stage 18 compatibility: procurement REQUEST review steps (approve/reject on /api/requests/[id]/). They move a request, never a tender award;
    // tests/unit/procurement-request.test.ts proves they are broker-only and that a tender is only created as a Draft.
    const requestRoutes = ["approve", "reject"].map((a) => `src/app/api/requests/[id]/${a}/route.ts`);
    expect(files.filter((f) => /approv|award|endors|reject|reevaluat/i.test(f) && !readOnlyAwardRoutes.includes(f) && !decisionRoutes.includes(f) && !reevaluationRoutes.includes(f) && !requestRoutes.includes(f))).toEqual([]);
    const { readFile: readRoute } = await import("node:fs/promises");
    expect(await readRoute(reevaluationRoutes[0]!, "utf8")).not.toMatch(/export (async )?function (GET|PUT|PATCH|DELETE)/);
    expect(await readRoute(reevaluationRoutes[1]!, "utf8")).not.toMatch(/export (async )?function (POST|PUT|PATCH|DELETE)/);
    for (const f of decisionRoutes) {
      const { readFile: read } = await import("node:fs/promises");
      expect(await read(f, "utf8")).not.toMatch(/export (async )?function (GET|PUT|PATCH|DELETE)/);
    }
    const { readFile } = await import("node:fs/promises");
    for (const f of files.filter((x) => readOnlyAwardRoutes.includes(x))) expect(await readFile(f, "utf8")).not.toMatch(/export (async )?function (POST|PUT|PATCH|DELETE)/);
  });
});

describe("Stage 10.3A: broker-defined weighted criteria (API, in-memory repositories)", () => {
  const criteria = [
    { name: "Technical approach", description: "Method", guidance: "Look at the work plan", weight: 60, maxScore: 10 },
    { name: "Team", weight: 40, maxScore: 10 },
  ];

  it("the broker sets criteria (ids generated by the server); weights must total 100; they are returned with the setup", async () => {
    const broker = await loginAs("Procurement Broker");
    const tender = makeTender({ brokerId: broker.userId });
    await world.tenders.create(tender);
    const t = tender.tenderId;
    expect((await setSetup(broker, t, { ...goodsSetup, criteria: [{ name: "A", weight: 50 }] })).status).toBe(400);
    expect((await setSetup(broker, t, { ...goodsSetup, criteria: [{ ...criteria[0], criterionId: "mine" }, criteria[1]] })).status).toBe(400); // ids are never client-supplied
    const ok = await setSetup(broker, t, { ...goodsSetup, criteria });
    expect(ok.status).toBe(200);
    const got = await call(getSetupRoute, broker, "GET", `/api/tenders/${t}/evaluation-setup`, { id: t });
    const stored = got.body.data.methodology.criteria as Array<{ criterionId: string; name: string }>;
    expect(stored).toHaveLength(2);
    expect(new Set(stored.map((c) => c.criterionId)).size).toBe(2);
  });

  it("criteria become immutable once a bid exists", async () => {
    const s = await scenario({ ...goodsSetup, criteria }, [100]);
    expect((await setSetup(s.broker, s.tenderId, { ...goodsSetup, criteria })).status).toBe(409);
  });

  it("evaluators score each criterion; the technical score is calculated, never typed; completion needs every criterion", async () => {
    const s = await scenario({ ...goodsSetup, criteria }, [100]);
    const setup = (await call(getSetupRoute, s.broker, "GET", `/api/tenders/${s.tenderId}/evaluation-setup`, { id: s.tenderId })).body.data.methodology;
    const [a, b] = setup.criteria as Array<{ criterionId: string }>;
    await closeTender(s.tenderId);
    const member = s.members[0]!;
    const created = await call(createEvaluationRoute as Handler, member, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] });
    const id = created.body.data.evaluation.evaluationId as string;
    const patch = (body: unknown) => call(scoreRoute, member, "PATCH", `/api/evaluations/${id}`, { id }, body);
    expect((await patch({ technicalScore: 90 })).status).toBeGreaterThanOrEqual(400); // typed total refused when criteria exist
    expect((await patch({ complianceResult: "Compliant", criterionScores: [{ criterionId: a!.criterionId, score: 8, evidenceReference: "Proposal p.2" }] })).status).toBe(200);
    expect((await call(completeRoute, member, "POST", `/api/evaluations/${id}/complete`, { id })).status).toBeGreaterThanOrEqual(400); // criterion b unscored
    expect((await patch({ criterionScores: [{ criterionId: "unknown", score: 1 }] })).status).toBeGreaterThanOrEqual(400);
    expect((await patch({ criterionScores: [{ criterionId: b!.criterionId, score: 11 }] })).status).toBeGreaterThanOrEqual(400);
    const scored = await patch({ criterionScores: [{ criterionId: b!.criterionId, score: 5, comment: "fine" }] });
    expect(scored.status).toBe(200);
    expect(scored.body.data.evaluation.technicalScore).toBe(68);
    expect((await call(completeRoute, member, "POST", `/api/evaluations/${id}/complete`, { id })).status).toBe(200);
  });

  it("backward compatible: a tender without criteria keeps the single technical score and refuses criterion scores", async () => {
    const s = await scenario(goodsSetup, [100]);
    await closeTender(s.tenderId);
    const member = s.members[0]!;
    const created = await call(createEvaluationRoute as Handler, member, "POST", "/api/evaluations", {}, { bidId: s.bidIds[0] });
    const id = created.body.data.evaluation.evaluationId as string;
    expect((await call(scoreRoute, member, "PATCH", `/api/evaluations/${id}`, { id }, { criterionScores: [{ criterionId: "x", score: 1 }] })).status).toBeGreaterThanOrEqual(400);
    expect((await call(scoreRoute, member, "PATCH", `/api/evaluations/${id}`, { id }, { technicalScore: 70, complianceResult: "Compliant" })).status).toBe(200);
  });
});

describe("Stage 10.3A: committee progress, collective evaluation and deliberation", () => {
  const progress = (a: Actor, t: string) => call(progressRoute, a, "GET", `/api/tenders/${t}/committee-progress`, { id: t });
  const collective = (a: Actor, t: string) => call(collectiveRoute, a, "GET", `/api/tenders/${t}/collective-evaluation`, { id: t });
  const deliberate = (a: Actor, t: string, body: unknown) => call(deliberateRoute, a, "POST", `/api/tenders/${t}/deliberations`, { id: t }, body);
  const log = (a: Actor, t: string) => call(listDeliberationsRoute, a, "GET", `/api/tenders/${t}/deliberations`, { id: t });

  /** Two bids; two members finish both, the third finishes only after the test says so. */
  async function partway() {
    const s = await scenario(goodsSetup, [100, 200]);
    await closeTender(s.tenderId);
    await evaluateBid(s, s.bidIds[0]!, { technicalScore: 90 }, [s.members[0]!]);
    await evaluateBid(s, s.bidIds[0]!, { technicalScore: 40 }, [s.members[1]!]);
    await evaluateBid(s, s.bidIds[0]!, { technicalScore: 70 }, [s.members[2]!]);
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 80 }, [s.members[0]!, s.members[1]!]);
    return s;
  }

  it("a committee member gets no ranking until every member has finished; the Administrator is unaffected", async () => {
    const s = await partway();
    const early = (await results(s.members[0]!, s.tenderId)).body.data;
    expect(early.collectiveReady).toBe(false);
    expect(early.ranking).toEqual([]);
    expect((await results(s.admin, s.tenderId)).body.data.ranking.length).toBe(2);
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 75 }, [s.members[2]!]);
    const late = (await results(s.members[0]!, s.tenderId)).body.data;
    expect(late.collectiveReady).toBe(true);
    expect(late.ranking).toHaveLength(2);
  });

  it("progress shows counts to the Administrator, the owning Broker and members, with no scores; others are refused", async () => {
    const s = await partway();
    for (const who of [s.admin, s.broker, s.members[0]!]) {
      const res = await progress(who, s.tenderId);
      expect(res.status).toBe(200);
      expect(res.body.data.collectiveReady).toBe(false);
      expect(res.body.data.members.map((m: { completed: number }) => m.completed).sort()).toEqual([1, 2, 2]);
      expect(JSON.stringify(res.body)).not.toMatch(/technicalScore|meanTechnical|"score"/);
    }
    const stranger = await loginAs("Procurement Broker");
    expect((await progress(stranger, s.tenderId)).status).toBe(404);
    const outsider = await loginAs("Evaluation Committee");
    expect((await progress(outsider, s.tenderId)).status).toBe(404);
    expect((await progress(await loginAs("Supplier"), s.tenderId)).status).toBe(403);
  });

  it("collective summary: refused until ready; then every member's scores, the mean, the spread and a flagged discrepancy (originals untouched)", async () => {
    const s = await partway();
    expect((await collective(s.members[0]!, s.tenderId)).status).toBe(409);
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 75 }, [s.members[2]!]);
    expect((await collective(s.broker, s.tenderId)).status).toBe(403);
    expect((await collective(s.admin, s.tenderId)).status).toBe(403);
    const res = await collective(s.members[0]!, s.tenderId);
    expect(res.status).toBe(200);
    const first = res.body.data.bids.find((b: { bidId: string }) => b.bidId === s.bidIds[0]);
    expect(first.criteria).toHaveLength(1);
    expect(first.criteria[0]).toMatchObject({ criterionId: null, min: 40, max: 90, spread: 50, discrepancy: true });
    expect(first.criteria[0].scores).toHaveLength(3);
    const second = res.body.data.bids.find((b: { bidId: string }) => b.bidId === s.bidIds[1]);
    expect(second.criteria[0].discrepancy).toBe(false);
    expect(res.body.data.aggregation).toMatch(/Mean/);
  });

  it("deliberation records: append-only, committee only, validated, closed once the report is submitted; scores unchanged", async () => {
    const s = await partway();
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 75 }, [s.members[2]!]);
    expect((await deliberate(s.members[0]!, s.tenderId, { kind: "Discrepancy review", note: "Why 90 vs 40?", bidId: s.bidIds[0], criterionId: null })).status).toBe(201);
    expect((await deliberate(s.members[1]!, s.tenderId, { kind: "Deliberation note", note: "We keep our scores; no agreement is needed." })).status).toBe(201);
    expect((await deliberate(s.members[1]!, s.tenderId, { kind: "Vote", note: "x" })).status).toBe(400);
    expect((await deliberate(s.members[1]!, s.tenderId, { kind: "Deliberation note", note: "   " })).status).toBe(400);
    expect((await deliberate(s.members[1]!, s.tenderId, { kind: "Deliberation note", note: "x", bidId: "not-a-bid" })).status).toBe(400);
    expect((await deliberate(s.members[1]!, s.tenderId, { kind: "Deliberation note", note: "x", extra: 1 })).status).toBe(400);
    expect((await deliberate(s.broker, s.tenderId, { kind: "Deliberation note", note: "x" })).status).toBe(403);
    expect((await log(s.broker, s.tenderId)).status).toBe(403);
    expect((await log(s.admin, s.tenderId)).status).toBe(403);
    const listed = (await log(s.members[2]!, s.tenderId)).body.data.records as Array<{ note: string }>;
    expect(listed.map((r) => r.note)).toEqual(["Why 90 vs 40?", "We keep our scores; no agreement is needed."]);
    const stored = (await results(s.members[0]!, s.tenderId)).body.data.ranking.find((r: { bidId: string }) => r.bidId === s.bidIds[0]);
    expect(stored.meanTechnicalScore).toBeCloseTo(66.666, 2); // the originals still decide the mean
    expect((await report(s.members[0]!, s.tenderId, { recommendedBidId: s.bidIds[0], summary: "Recommended." })).status).toBe(201);
    expect((await deliberate(s.members[0]!, s.tenderId, { kind: "Deliberation note", note: "Too late" })).status).toBe(409);
  });

  it("tells the committee once when the last individual evaluation is complete", async () => {
    const s = await partway();
    await world.runner().run();
    const before = [...world.workflowEvents.events.values()].filter((e) => e.type === "committee.collective_ready" && e.entityId === s.tenderId).length;
    expect(before).toBe(0);
    await evaluateBid(s, s.bidIds[1]!, { technicalScore: 75 }, [s.members[2]!]);
    await world.runner().run();
    await world.runner().run();
    const events = [...world.workflowEvents.events.values()].filter((e) => e.type === "committee.collective_ready" && e.entityId === s.tenderId);
    expect(events).toHaveLength(1);
  });
});
