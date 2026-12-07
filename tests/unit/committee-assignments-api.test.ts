import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as mine } from "@/app/api/committee/assignments/route";
import { TenderManagementUseCase } from "@/usecases/tender/TenderManagementUseCase";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { User } from "@/entities/User";
import { generateId } from "@/shared/utilities/uuid";
import { makeTender, TENDER_NOW } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type World = Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
const PASSWORD = "correct horse battery";
let world: World; let n = 0;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

async function loginAs(roleName: RoleName) {
  const email = `u${(n += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const r = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return { cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}
const get = (cookie?: string) => mine(new Request(`${APP_ORIGIN}/api/committee/assignments`, { headers: cookie ? { Cookie: cookie } : {} }));

describe("GET /api/committee/assignments", () => {
  it("returns only the caller's own active assignments with a tender summary", async () => {
    const a = await loginAs("Evaluation Committee"); const b = await loginAs("Evaluation Committee");
    const t1 = makeTender({ brokerId: "br" }); const t2 = makeTender({ brokerId: "br" }); const t3 = makeTender({ brokerId: "br" });
    for (const t of [t1, t2, t3]) await world.tenders.create(t);
    await world.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: t1.tenderId, evaluatorId: a.userId, assignedBy: "admin", now: TENDER_NOW }));
    await world.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: t2.tenderId, evaluatorId: b.userId, assignedBy: "admin", now: TENDER_NOW }));
    const removed = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: t3.tenderId, evaluatorId: a.userId, assignedBy: "admin", now: TENDER_NOW });
    removed.remove("admin", TENDER_NOW);
    await world.assignments.create(removed);
    const res = await get(a.cookie); const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.assignments).toHaveLength(1);
    expect(body.data.assignments[0].tender.tenderId).toBe(t1.tenderId);
    expect(body.data.assignments[0].tender.title).toBe(t1.title);
    expect(JSON.stringify(body)).not.toContain(t2.tenderId);
  });
  it("refuses anonymous callers and non-committee roles", async () => {
    expect((await get()).status).toBe(401);
    for (const role of ["Administrator", "Procurement Broker", "Supplier"] as const) {
      const u = await loginAs(role);
      expect([401, 403]).toContain((await get(u.cookie)).status);
    }
  });
});

describe("GET /api/tenders/[id] for the Committee (read-only, assigned only)", () => {
  const uc = () => new TenderManagementUseCase(world.authorize, world.tenders, world.users, world.roles, undefined, undefined, undefined, world.assignments);
  const read = (who: { userId: string }, id: string) => uc().getTender({ actingUserId: who.userId, tenderId: id }).then(() => 200, (e: { httpStatus?: number }) => e.httpStatus ?? 500);
  it("allows an active conflict-free assignment and refuses everything else", async () => {
    const a = await loginAs("Evaluation Committee"); const other = await loginAs("Evaluation Committee"); const c = await loginAs("Evaluation Committee");
    const t = makeTender({ brokerId: "br" }); await world.tenders.create(t);
    const mk = (who: string) => CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: t.tenderId, evaluatorId: who, assignedBy: "admin", now: TENDER_NOW });
    await world.assignments.create(mk(a.userId));
    const conflicted = mk(c.userId); conflicted.declare(true, "related", TENDER_NOW); await world.assignments.create(conflicted);
    expect(await read(a, t.tenderId)).toBe(200);
    expect(await read(other, t.tenderId)).toBe(404);
    expect(await read(c, t.tenderId)).toBe(404);
    // without the assignments repository the Committee stays refused, as before Stage 10.1
    const closed = new TenderManagementUseCase(world.authorize, world.tenders, world.users, world.roles);
    await expect(closed.getTender({ actingUserId: a.userId, tenderId: t.tenderId })).rejects.toBeDefined();
  });
});
