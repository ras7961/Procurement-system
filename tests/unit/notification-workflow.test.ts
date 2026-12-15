import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as approveRoute } from "@/app/api/awards/[id]/approve/route";
import { POST as returnRoute } from "@/app/api/awards/[id]/return/route";
import { POST as reevaluateRoute } from "@/app/api/awards/[id]/reevaluation/route";
import { POST as completeRoute } from "@/app/api/evaluations/[id]/complete/route";
import { PATCH as scoreRoute } from "@/app/api/evaluations/[id]/route";
import { POST as createEvaluationRoute } from "@/app/api/evaluations/route";
import { POST as assignRoute } from "@/app/api/tenders/[id]/committee/route";
import { POST as declareRoute } from "@/app/api/tenders/[id]/committee/declaration/route";
import { POST as submitReportRoute } from "@/app/api/tenders/[id]/evaluation-report/route";
import { PUT as putSetupRoute } from "@/app/api/tenders/[id]/evaluation-setup/route";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { User } from "@/entities/User";
import { GET as listNotificationsRoute } from "@/app/api/notifications/route";
import { GET as unreadCountRoute } from "@/app/api/notifications/unread-count/route";
import { POST as markOneRoute } from "@/app/api/notifications/[id]/read/route";
import { POST as markManyRoute } from "@/app/api/notifications/read/route";
import { generateId } from "@/shared/utilities/uuid";
import { makeBid, makeSupplier, makeTender, TENDER_DEADLINE, TENDER_NOW } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// IN-MEMORY test doubles only (no MongoDB). STAGE 7 END TO END: the whole flow runs through the real routes, controllers and use cases, then the REAL
// notification processor turns the recorded events into notifications and the real notification routes serve them. Originally the Stage 6F flow:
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

const mine = async (actor: Actor, query = "") => (await call(listNotificationsRoute as Handler, actor, "GET", `/api/notifications${query}`)).body.data as { notifications: Array<{ notificationId: string; type: string; relatedEntityType: string; relatedEntityId: string; title: string; message: string; read: boolean }>; unreadCount: number; nextCursor: string | null };
const typesFor = async (actor: Actor) => (await mine(actor)).notifications.map((n) => n.type).sort();
const process = () => world.runner().run();

describe("notifications from the real workflow", () => {
  it("tells the right people, only about what they may know, and nobody else", async () => {
    const s = await evaluatedTender();
    const official = await loginAs("Administrator");
    await grant(official.userId, s.tenderId);
    const outsider = await loginAs("Procurement Broker");
    const outsideSupplier = await loginAs("Supplier");
    const outsideMember = await loginAs("Evaluation Committee");
    const summary = await process();
    expect(summary).toMatchObject({ failed: 0, retried: 0 });
    expect((await typesFor(s.members[0]!)).filter((t) => !t.startsWith("committee."))).toEqual([]); // the submitting member is not told about their own report (assignment notices are separate)
    expect(await typesFor(s.members[1]!)).toContain("evaluation.report.completed");
    expect(await typesFor(s.members[2]!)).toContain("evaluation.report.completed");
    expect(await typesFor(s.broker)).toEqual(expect.arrayContaining(["evaluation.report.completed", "award.pending_approval"]));
    expect(await typesFor(official)).toEqual(["award.pending_approval"]);
    const supplierUser = (await world.suppliers.findById(s.supplierId))!.userId;
    const rivalUser = (await world.suppliers.findById(s.loser.supplierId))!.userId;
    expect(world.notifications.items.size).toBeGreaterThan(0);
    for (const n of world.notifications.items.values()) {
      expect([supplierUser, rivalUser]).not.toContain(n.recipientUserId);
      for (const stranger of [outsider, outsideSupplier, outsideMember]) expect(n.recipientUserId).not.toBe(stranger.userId);
    }
    expect((await decide(approveRoute as Handler, official, s.award.awardId)).status).toBe(200);
    await process();
    expect(await typesFor(s.broker)).toContain("award.approved");
    const winner = [...world.notifications.items.values()].filter((n) => n.recipientUserId === supplierUser).map((n) => n.type);
    expect(winner).toEqual(["award.approved"]);
    // The losing bidder is told the result, but only that their bid was not selected.
    const loser = [...world.notifications.items.values()].filter((n) => n.recipientUserId === rivalUser).map((n) => n.type);
    expect(loser).toEqual(["award.not_selected"]);
  });

  it("notifications carry no scores, prices, justification text or names", async () => {
    const s = await evaluatedTender();
    const official = await loginAs("Administrator");
    await grant(official.userId, s.tenderId);
    await decide(approveRoute as Handler, official, s.award.awardId, { justification: "SECRET-JUSTIFICATION-TEXT" });
    await process();
    const all = JSON.stringify([...world.notifications.items.values()].map((n) => n.toJSON()));
    expect(all).not.toMatch(/SECRET-JUSTIFICATION|Abyssinia|score|price/i);
    const listed = await call(listNotificationsRoute as Handler, s.broker, "GET", "/api/notifications");
    expect(listed.raw).not.toMatch(/SECRET-JUSTIFICATION|recipientUserId|eventId/);
  });

  it("reevaluation: returned award, started and replacement report each reach the broker and the counted committee", async () => {
    const s = await evaluatedTender();
    const official = await loginAs("Administrator");
    await grant(official.userId, s.tenderId);
    expect((await decide(returnRoute as Handler, official, s.award.awardId, { justification: "Scores need another look." })).status).toBe(200);
    expect((await reevaluate(s.members[1]!, s.award.awardId)).status).toBe(201);
    await scoreRound(s, false);
    expect((await submitReport(s, s.members[0]!, s.loser.bidId)).status).toBe(201);
    await process();
    expect(await typesFor(s.broker)).toEqual(expect.arrayContaining(["award.returned", "reevaluation.initiated", "evaluation.report.replaced", "award.pending_approval"]));
    expect(await typesFor(s.members[2]!)).toEqual(expect.arrayContaining(["award.returned", "reevaluation.initiated", "evaluation.report.replaced"]));
    expect(world.workflowEvents.all().filter((e) => e.type === "award.pending_approval" && e.references.tenderId === s.tenderId)).toHaveLength(2);
    expect(await tenderStatus(s.tenderId)).toBe("Closed");
  });

  it("a member removed from the committee, or one who declared a conflict, is not told", async () => {
    const s = await evaluatedTender();
    const removed = (await world.assignments.findByTenderAndEvaluator(s.tenderId, s.members[2]!.userId))!;
    removed.remove(s.admin.userId, new Date());
    await world.assignments.update(removed);
    expect((await world.assignments.findByTenderAndEvaluator(s.tenderId, s.members[1]!.userId))!.isCounted).toBe(true);
    const conflicted = await loginAs("Evaluation Committee");
    const { CommitteeAssignment } = await import("@/entities/CommitteeAssignment");
    const extra = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: conflicted.userId, assignedBy: s.admin.userId, now: TENDER_NOW });
    extra.declare(true, "A relative bid on this tender.", TENDER_NOW);
    await world.assignments.create(extra);
    expect(extra.isCounted).toBe(false);
    await process();
    expect(await typesFor(s.members[2]!)).toEqual([]);
    expect(await typesFor(conflicted)).toEqual([]);
    expect(await typesFor(s.members[1]!)).toContain("evaluation.report.completed"); // a counted member is still told
  });

  it("a suspended recipient is skipped, not failed", async () => {
    const s = await evaluatedTender();
    await world.users.updateStatus(s.broker.userId, "Suspended");
    const summary = await process();
    expect(summary.failed).toBe(0);
    expect([...world.notifications.items.values()].filter((n) => n.recipientUserId === s.broker.userId)).toHaveLength(0);
    expect(world.workflowEvents.all().every((e) => e.status === "Processed")).toBe(true);
  });
});

describe("the notification API", () => {
  async function withNotifications() {
    const s = await evaluatedTender();
    await process();
    return s;
  }
  it("requires a session; a signed-out caller gets 401 and nothing else", async () => {
    for (const [route, method, path] of [[listNotificationsRoute, "GET", "/api/notifications"], [unreadCountRoute, "GET", "/api/notifications/unread-count"]] as const) {
      expect((await call(route as Handler, null, method, path)).status).toBe(401);
    }
    expect((await call(markManyRoute as Handler, null, "POST", "/api/notifications/read", {}, { all: true })).status).toBe(401);
  });
  it("lists only the caller's own notifications with a matching unread count and no-store headers", async () => {
    const s = await withNotifications();
    const res = await call(listNotificationsRoute as Handler, s.broker, "GET", "/api/notifications");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    for (const n of res.body.data.notifications as Array<{ notificationId: string }>) expect(world.notifications.items.get(n.notificationId)!.recipientUserId).toBe(s.broker.userId);
    expect(res.body.data.unreadCount).toBe(res.body.data.notifications.length);
    const count = await call(unreadCountRoute as Handler, s.broker, "GET", "/api/notifications/unread-count");
    expect(count.body.data).toEqual({ unreadCount: res.body.data.unreadCount });
  });
  it("cannot read, mark or count another user's notifications; a foreign id looks exactly like a missing one", async () => {
    const s = await withNotifications();
    const brokerNote = (await mine(s.broker)).notifications[0]!;
    const memberBefore = (await mine(s.members[1]!)).unreadCount;
    const foreign = await call(markOneRoute as Handler, s.members[1]!, "POST", `/api/notifications/${brokerNote.notificationId}/read`, { id: brokerNote.notificationId }, {});
    const missing = await call(markOneRoute as Handler, s.members[1]!, "POST", "/api/notifications/does-not-exist/read", { id: "does-not-exist" }, {});
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
    expect(world.notifications.items.get(brokerNote.notificationId)!.isRead).toBe(false);
    expect((await mine(s.members[1]!)).unreadCount).toBe(memberBefore);
    const bulk = await call(markManyRoute as Handler, s.members[1]!, "POST", "/api/notifications/read", {}, { notificationIds: [brokerNote.notificationId] });
    expect(bulk.status).toBe(200);
    expect(bulk.body.data.marked).toBe(0);
    expect(world.notifications.items.get(brokerNote.notificationId)!.isRead).toBe(false);
  });
  it("a recipient cannot be chosen by the client", async () => {
    const s = await withNotifications();
    const other = (await mine(s.members[1]!)).notifications[0]!;
    expect((await call(markManyRoute as Handler, s.broker, "POST", "/api/notifications/read", {}, { notificationIds: [other.notificationId], recipientUserId: s.members[1]!.userId })).status).toBe(400);
    const list = await call(listNotificationsRoute as Handler, s.broker, "GET", `/api/notifications?recipientUserId=${s.members[1]!.userId}`);
    expect(list.status).toBe(200);
    expect(list.body.data.notifications.every((n: { notificationId: string }) => world.notifications.items.get(n.notificationId)!.recipientUserId === s.broker.userId)).toBe(true);
  });
  it("marking read is idempotent and keeps the first read time; 'all' works; the count follows", async () => {
    const s = await withNotifications();
    const before = await mine(s.broker);
    const first = before.notifications[0]!;
    const one = await call(markOneRoute as Handler, s.broker, "POST", `/api/notifications/${first.notificationId}/read`, { id: first.notificationId }, {});
    expect(one.status).toBe(200);
    expect(one.body.data.unreadCount).toBe(before.unreadCount - 1);
    const firstReadAt = one.body.data.notification.readAt;
    world.clock.now = new Date(world.clock.now.getTime() + 60_000);
    const again = await call(markOneRoute as Handler, s.broker, "POST", `/api/notifications/${first.notificationId}/read`, { id: first.notificationId }, {});
    expect(again.body.data.notification.readAt).toBe(firstReadAt);
    expect(again.body.data.unreadCount).toBe(before.unreadCount - 1);
    const all = await call(markManyRoute as Handler, s.broker, "POST", "/api/notifications/read", {}, { all: true });
    expect(all.body.data.unreadCount).toBe(0);
    expect((await mine(s.broker, "?unread=true")).notifications).toHaveLength(0);
  });
  it("validates input strictly: bad limit, cursor, unread flag, ids, extra fields, wrong origin, bad JSON", async () => {
    const s = await withNotifications();
    for (const q of ["?limit=0", "?limit=101", "?limit=abc", "?unread=maybe", "?cursor=%00bad"]) expect((await call(listNotificationsRoute as Handler, s.broker, "GET", `/api/notifications${q}`)).status).toBe(400);
    for (const body of [{}, { notificationIds: [] }, { notificationIds: ["a b"] }, { notificationIds: Array.from({ length: 101 }, (_, i) => `id${i}`) }, { all: false }, { all: true, extra: 1 }]) {
      expect((await call(markManyRoute as Handler, s.broker, "POST", "/api/notifications/read", {}, body)).status).toBe(400);
    }
    expect((await call(markManyRoute as Handler, s.broker, "POST", "/api/notifications/read", {}, { all: true }, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await call(markManyRoute as Handler, s.broker, "POST", "/api/notifications/read", {}, "not json", { "Content-Type": "application/json" })).status).toBe(400);
  });
  it("paginates with a stable cursor and never returns more than the limit", async () => {
    const s = await withNotifications();
    const total = (await mine(s.broker)).notifications.length;
    expect(total).toBeGreaterThanOrEqual(2);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof mine>> = await mine(s.broker, `?limit=1${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.notifications.length).toBeLessThanOrEqual(1);
      seen.push(...page.notifications.map((n) => n.notificationId));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
  });
  it("a notification grants nothing: a user who is not party to the award cannot read it", async () => {
    const s = await withNotifications();
    const outsider = await loginAs("Procurement Broker");
    const award = await call((await import("@/app/api/awards/[id]/route")).GET as Handler, outsider, "GET", `/api/awards/${s.award.awardId}`, { id: s.award.awardId });
    expect([403, 404]).toContain(award.status);
  });
});
