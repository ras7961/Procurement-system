import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as approveRoute } from "@/app/api/awards/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/awards/[id]/reject/route";
import { POST as returnRoute } from "@/app/api/awards/[id]/return/route";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { User } from "@/entities/User";
import { generateId } from "@/shared/utilities/uuid";
import { buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { TENDER_NOW } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type Handler = (r: Request, c: never) => Promise<Response>;
interface Actor { cookie: string; userId: string }
const PASSWORD = "correct horse battery";
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let counter = 0;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

async function loginAs(roleName: string): Promise<Actor> {
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName as never))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const response = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function decide(route: Handler, actor: Actor | null, awardId: string, body: unknown = { justification: "Reviewed." }): Promise<{ status: number; raw: string; body: any }> {
  const res = await route(new Request(`${APP_ORIGIN}/api/awards/${awardId}/x`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json", ...(actor ? { Cookie: actor.cookie } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: awardId }) } as never);
  const raw = await res.text();
  return { status: res.status, raw, body: JSON.parse(raw) };
}
async function scene(opts: { bidderAccount?: Actor; authority?: Actor } = {}) {
  world.clock.now = TENDER_NOW;
  const s = await buildAwardScenario(world as unknown as ScenarioRepos, { supplierUserId: opts.bidderAccount?.userId });
  const award = await world.prepareAward.prepare(s.tenderId);
  if (opts.authority) await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: opts.authority.userId, tenderId: s.tenderId, assignedBy: "test-admin", now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 86_400_000) }));
  return { ...s, award };
}
const ROUTES: Array<[string, Handler]> = [["approve", approveRoute as Handler], ["reject", rejectRoute as Handler], ["return", returnRoute as Handler]];

describe("conflict-of-interest enforcement through the three decision endpoints", () => {
  it("refuses a bidder-affiliated official on approve, reject AND return with a generic message: no supplier, bid or tender detail", async () => {
    const official = await loginAs("Administrator");
    const s = await scene({ bidderAccount: official, authority: official });
    for (const [, route] of ROUTES) {
      const r = await decide(route, official, s.award.awardId);
      expect(r.status).toBe(403);
      expect(r.body.error).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED" }); // the specific category goes to the audit log, not to the response
      expect(r.raw).not.toMatch(/BIDDER|affiliat/i);
      for (const secret of [s.supplier.supplierId, s.bid.bidId, s.rival.supplierId, s.rival.bidId, s.tenderId]) expect(r.raw).not.toContain(secret);
    }
    expect((await world.tenders.findById(s.tenderId))!.status).toBe("Closed");
    expect(await world.awardDecisions.findByAwardId(s.award.awardId)).toEqual([]);
  });
  it("authority is validated BEFORE any conflict or award detail: an official without authority learns nothing, conflicted or not", async () => {
    const bidderAdmin = await loginAs("Administrator");
    const s = await scene({ bidderAccount: bidderAdmin }); // conflicted AND no authority
    const plain = await loginAs("Administrator"); // no authority
    for (const actor of [bidderAdmin, plain]) {
      for (const [, route] of ROUTES) {
        const r = await decide(route, actor, s.award.awardId);
        expect([r.status, r.body.error.code]).toEqual([403, "AWARD_AUTHORITY_DENIED"]);
        for (const secret of [s.supplier.supplierId, s.bid.bidId, s.rival.bidId, "BIDDER_AFFILIATED", "PendingApproval"]) expect(r.raw).not.toContain(secret);
      }
    }
  });
  it("cannot be steered by the client: supplier, affiliation, conflict or identity fields in the body are rejected, and the session user is what counts", async () => {
    const official = await loginAs("Administrator");
    const s = await scene({ bidderAccount: official, authority: official });
    for (const extra of [{ supplierId: "other" }, { affiliatedSupplierId: "none" }, { conflictFree: true }, { actingUserId: "someone-else" }, { decidedBy: "someone-else" }, { userId: "x" }]) {
      for (const [, route] of ROUTES) expect((await decide(route, official, s.award.awardId, { justification: "ok", ...extra })).status).toBe(400);
    }
    expect((await decide(approveRoute as Handler, null, s.award.awardId)).status).toBe(401);
    expect((await world.awards.findById(s.award.awardId))!.status).toBe("PendingApproval");
  });
  it("lets an unaffiliated official with a valid authority decide (control case)", async () => {
    const official = await loginAs("Administrator");
    const s = await scene({ authority: official });
    const r = await decide(approveRoute as Handler, official, s.award.awardId, { justification: "All criteria met." });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ tenderAwarded: true, decision: { decidedBy: official.userId } });
  });
});
