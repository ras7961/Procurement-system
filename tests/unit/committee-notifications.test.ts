import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listNotificationsRoute } from "@/app/api/notifications/route";
import { POST as declareRoute } from "@/app/api/tenders/[id]/committee/declaration/route";
import { DELETE as removeRoute, PATCH as deadlineRoute } from "@/app/api/tenders/[id]/committee/[evaluatorId]/route";
import { POST as assignRoute } from "@/app/api/tenders/[id]/committee/route";
import { User } from "@/entities/User";
import { generateId } from "@/shared/utilities/uuid";
import { makeTender, TENDER_NOW } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

// IN-MEMORY test doubles only (no MongoDB). Stage 10.3A: committee assignment notifications through the real routes, the real outbox
// recorder and the real notification processor.
type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
type Handler = (request: Request, context: never) => Promise<Response>;
interface Actor { cookie: string; userId: string }
const PASSWORD = "correct horse battery";
const DAY = 86_400_000;
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let counter = 0;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(handler: Handler, actor: Actor | null, method: string, path: string, params: Record<string, string> = {}, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await handler(new Request(`${APP_ORIGIN}${path}`, {
    method, headers: { Origin: APP_ORIGIN, ...(actor ? { Cookie: actor.cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { params: Promise.resolve(params) } as never);
  return { status: res.status, body: JSON.parse(await res.text()) };
}
async function loginAs(roleName: RoleName): Promise<Actor> {
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const response = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}
const processEvents = () => world.runner().run();
const inbox = async (actor: Actor) => (await call(listNotificationsRoute as Handler, actor, "GET", "/api/notifications")).body.data.notifications as Array<{ type: string; title: string; message: string; relatedEntityType: string; relatedEntityId: string }>;
const assign = (admin: Actor, t: string, evaluatorId: string) => call(assignRoute, admin, "POST", `/api/tenders/${t}/committee`, { id: t }, { evaluatorId });
const setDeadline = (actor: Actor, t: string, evaluatorId: string, deadline: string | null) => call(deadlineRoute, actor, "PATCH", `/api/tenders/${t}/committee/${evaluatorId}`, { id: t, evaluatorId }, { deadline });

async function setup() {
  const admin = await loginAs("Administrator");
  const broker = await loginAs("Procurement Broker");
  const tender = makeTender({ brokerId: broker.userId });
  tender.publish(TENDER_NOW);
  await world.tenders.create(tender);
  world.clock.now = TENDER_NOW;
  const a = await loginAs("Evaluation Committee");
  const b = await loginAs("Evaluation Committee");
  return { admin, broker, a, b, t: tender.tenderId };
}

describe("committee assignment notifications", () => {
  it("a new assignment notifies only the assigned member, with a fixed title and a link to the tender; reruns add nothing", async () => {
    const s = await setup();
    expect((await assign(s.admin, s.t, s.a.userId)).status).toBe(201);
    await processEvents();
    const mine = await inbox(s.a);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ type: "committee.assigned", title: "New evaluation assignment", relatedEntityType: "tender", relatedEntityId: s.t });
    expect(await inbox(s.b)).toHaveLength(0);
    expect((await inbox(s.broker)).filter((n) => n.type.startsWith("committee."))).toHaveLength(0);
    await processEvents();
    await processEvents();
    expect(await inbox(s.a)).toHaveLength(1);
  });

  it("an assigned member is told even before declaring; the deadline is added to the text only when set", async () => {
    const s = await setup();
    await assign(s.admin, s.t, s.a.userId);
    const deadline = new Date(TENDER_NOW.getTime() + 20 * DAY).toISOString();
    expect((await setDeadline(s.admin, s.t, s.a.userId, deadline)).status).toBe(200);
    await processEvents();
    const types = (await inbox(s.a)).map((n) => n.type).sort();
    expect(types).toEqual(["committee.assigned", "committee.assignment_changed"]);
    const changed = (await inbox(s.a)).find((n) => n.type === "committee.assignment_changed")!;
    expect(changed.message).toContain(`Deadline: ${deadline.slice(0, 10)}.`);
  });

  it("deadline changes: past dates and bad input refused; only the Administrator may set; an unchanged deadline records nothing new", async () => {
    const s = await setup();
    await assign(s.admin, s.t, s.a.userId);
    expect((await setDeadline(s.admin, s.t, s.a.userId, new Date(TENDER_NOW.getTime() - DAY).toISOString())).status).toBe(400);
    expect((await setDeadline(s.admin, s.t, s.a.userId, "not a date")).status).toBe(400);
    const future = new Date(TENDER_NOW.getTime() + 10 * DAY).toISOString();
    expect((await setDeadline(s.broker, s.t, s.a.userId, future)).status).toBe(403);
    expect((await setDeadline(s.a, s.t, s.a.userId, future)).status).toBe(403);
    expect((await setDeadline(s.admin, s.t, s.b.userId, future)).status).toBeGreaterThanOrEqual(400); // b is not assigned
    expect((await setDeadline(s.admin, s.t, s.a.userId, future)).status).toBe(200);
    await processEvents();
    expect((await setDeadline(s.admin, s.t, s.a.userId, future)).status).toBe(200); // same value
    await processEvents();
    expect((await inbox(s.a)).filter((n) => n.type === "committee.assignment_changed")).toHaveLength(1);
  });

  it("removal tells the removed member (and no other member)", async () => {
    const s = await setup();
    await assign(s.admin, s.t, s.a.userId);
    await assign(s.admin, s.t, s.b.userId);
    await processEvents();
    expect((await call(removeRoute, s.admin, "DELETE", `/api/tenders/${s.t}/committee/${s.a.userId}`, { id: s.t, evaluatorId: s.a.userId })).status).toBe(200);
    await processEvents();
    expect((await inbox(s.a)).map((n) => n.type)).toContain("committee.assignment_removed");
    expect((await inbox(s.b)).map((n) => n.type)).not.toContain("committee.assignment_removed");
  });

  it("deadline reminders: recorded once for a counted member within the window, never for a member with a declared conflict", async () => {
    const s = await setup();
    await assign(s.admin, s.t, s.a.userId);
    await assign(s.admin, s.t, s.b.userId);
    await call(declareRoute, s.a, "POST", `/api/tenders/${s.t}/committee/declaration`, { id: s.t }, { hasConflict: false });
    await call(declareRoute, s.b, "POST", `/api/tenders/${s.t}/committee/declaration`, { id: s.t }, { hasConflict: true, details: "Related to a bidder" });
    const soon = new Date(TENDER_NOW.getTime() + 3 * DAY).toISOString();
    await setDeadline(s.admin, s.t, s.a.userId, soon);
    await setDeadline(s.admin, s.t, s.b.userId, soon);
    await processEvents();
    await processEvents();
    await processEvents();
    expect((await inbox(s.a)).filter((n) => n.type === "committee.deadline_approaching")).toHaveLength(1);
    expect((await inbox(s.b)).filter((n) => n.type === "committee.deadline_approaching")).toHaveLength(0);
  });

  it("the notification text comes from fixed templates: no tender title, no names, no scores", async () => {
    const s = await setup();
    await assign(s.admin, s.t, s.a.userId);
    await processEvents();
    for (const n of await inbox(s.a)) {
      expect(n.message).not.toMatch(/\d{3,}/); // no figures other than a date
      expect(JSON.stringify(n)).not.toContain(makeTender().title);
    }
  });
});
