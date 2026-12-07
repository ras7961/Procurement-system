import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listRoute } from "@/app/api/awards/route";
import { GET as getRoute } from "@/app/api/awards/[id]/route";
import { GET as resultsRoute } from "@/app/api/tenders/[id]/evaluation-results/route";
import { GET as methodRoute } from "@/app/api/tenders/[id]/evaluation-setup/route";
import { Award } from "@/entities/Award";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { EvaluationSetup } from "@/entities/EvaluationSetup";
import { User } from "@/entities/User";
import { generateId } from "@/shared/utilities/uuid";
import { TENDER_NOW } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
interface Actor { cookie: string; userId: string }
const PASSWORD = "correct horse battery";
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let counter = 0;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

async function loginAs(roleName: RoleName): Promise<Actor> {
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const response = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(handler: (r: Request, c: never) => Promise<Response>, actor: Actor | null, path: string, params: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers }> {
  const res = await handler(new Request(`${APP_ORIGIN}${path}`, { headers: { Origin: APP_ORIGIN, ...(actor ? { Cookie: actor.cookie } : {}) } }), { params: Promise.resolve(params) } as never);
  return { status: res.status, body: JSON.parse(await res.text()), headers: res.headers };
}

/** An award stored directly (no endpoint creates one) for a tender owned by `broker`. */
/** `approved` awards are visible to the tender's own broker (to create the contract); pending ones only to the assigned approver. */
async function seed(broker: Actor, committee?: Actor, conflicted = false, approved = true) {
  const tenderId = generateId();
  const { makeTender } = await import("../support/fixtures");
  const tender = makeTender({ tenderId, brokerId: broker.userId });
  await world.tenders.create(tender);
  if (committee) {
    const a = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId, evaluatorId: committee.userId, assignedBy: "admin", now: TENDER_NOW });
    if (conflicted) a.declare(true, "Related to a bidder", TENDER_NOW);
    else a.declare(false, "", TENDER_NOW);
    await world.assignments.create(a);
  }
  const award = Award.create({ awardId: generateId(), tenderId, evaluationReportId: `r-${tenderId}`, recommendedBidId: "b-1", selectedSupplierId: "s-1", createdBy: "someone", now: TENDER_NOW });
  if (approved) award.applyDecision("Approved", TENDER_NOW);
  await world.awards.create(award);
  return award;
}

describe("award read API", () => {
  it("lets the assigned approver (another Broker) see the award of that tender, but not others, and not after expiry", async () => {
    const [broker, approver] = await Promise.all([loginAs("Procurement Broker"), loginAs("Procurement Broker")]);
    const award = await seed(broker, undefined, false, false); // pending: private to the approver
    const unrelated = await seed(await loginAs("Procurement Broker"), undefined, false, false);
    const ids = async () => (await call(listRoute, approver, "/api/awards?limit=100")).body.data.awards.map((x: { awardId: string }) => x.awardId);
    expect(await ids()).toEqual([]);
    expect((await call(getRoute, approver, `/api/awards/${award.awardId}`, { id: award.awardId })).status).toBe(404);
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: approver.userId, tenderId: award.tenderId, assignedBy: "admin", now: new Date(), expiresAt: new Date(Date.now() + 86_400_000) }));
    expect(await ids()).toEqual([award.awardId]);
    // Only the assigned approver handles it: the tender's own broker no longer sees this award, other brokers never did.
    expect((await call(getRoute, broker, `/api/awards/${award.awardId}`, { id: award.awardId })).status).toBe(404);
    expect((await call(listRoute, broker, "/api/awards?limit=100")).body.data.awards.map((x: { awardId: string }) => x.awardId)).not.toContain(award.awardId);
    expect((await call(getRoute, approver, `/api/awards/${award.awardId}`, { id: award.awardId })).status).toBe(200);
    expect((await call(getRoute, approver, `/api/awards/${unrelated.awardId}`, { id: unrelated.awardId })).status).toBe(404);
    // The approver may read that tender's evaluation (results, methodology) to check before deciding, but no other tender's.
    for (const t of [award.tenderId, unrelated.tenderId]) await world.setups.save(EvaluationSetup.restore({ tenderId: t, procurementType: "Goods", method: "LowestEvaluatedPrice", minimumTechnicalScore: 60, technicalWeight: null, financialWeight: null, updatedBy: "u", updatedAt: TENDER_NOW }));
    for (const route of [resultsRoute, methodRoute]) {
      expect([200, 409]).toContain((await call(route, approver, `/api/tenders/${award.tenderId}/x`, { id: award.tenderId })).status); // allowed (409 = tender not Closed yet), never 404/403
      expect((await call(route, approver, `/api/tenders/${unrelated.tenderId}/x`, { id: unrelated.tenderId })).status).toBe(404);
    }
    const expired = await loginAs("Procurement Broker");
    const award2 = await seed(broker, undefined, false, false);
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: expired.userId, tenderId: award2.tenderId, assignedBy: "admin", now: new Date(Date.now() - 7_200_000), expiresAt: new Date(Date.now() - 3_600_000) }));
    expect((await call(getRoute, expired, `/api/awards/${award2.awardId}`, { id: award2.awardId })).status).toBe(404);
  });

  it("shows the Administrator every award and the Broker only awards of their own tenders, with no-store caching", async () => {
    const [admin, broker, other] = await Promise.all([loginAs("Administrator"), loginAs("Procurement Broker"), loginAs("Procurement Broker")]);
    const mine = await seed(broker);
    const theirs = await seed(other);
    const ids = async (a: Actor) => (await call(listRoute, a, "/api/awards?limit=100")).body.data.awards.map((x: { awardId: string }) => x.awardId);
    expect(await ids(broker)).toEqual([mine.awardId]);
    expect(await ids(other)).toEqual([theirs.awardId]);
    expect(await ids(admin)).toEqual(expect.arrayContaining([mine.awardId, theirs.awardId]));
    const one = await call(getRoute, broker, `/api/awards/${mine.awardId}`, { id: mine.awardId });
    expect(one.status).toBe(200);
    expect(one.headers.get("cache-control")).toMatch(/no-store/);
    expect(one.body.data.award).toMatchObject({ status: "Approved", tenderId: mine.tenderId, selectedSupplierId: "s-1" });
    expect((await call(getRoute, broker, `/api/awards/${theirs.awardId}`, { id: theirs.awardId })).status).toBe(404);
    expect((await call(getRoute, admin, `/api/awards/${theirs.awardId}`, { id: theirs.awardId })).status).toBe(200);
    expect((await call(getRoute, admin, "/api/awards/none", { id: "none" })).status).toBe(404);
  });
  it("shows a committee member only awards of tenders where they hold a counted assignment", async () => {
    const [broker, member, outsider, conflicted] = await Promise.all([loginAs("Procurement Broker"), loginAs("Evaluation Committee"), loginAs("Evaluation Committee"), loginAs("Evaluation Committee")]);
    const award = await seed(broker, member);
    const conflictedAward = await seed(broker, conflicted, true);
    expect((await call(getRoute, member, `/api/awards/${award.awardId}`, { id: award.awardId })).status).toBe(200);
    expect((await call(getRoute, outsider, `/api/awards/${award.awardId}`, { id: award.awardId })).status).toBe(404);
    expect((await call(getRoute, conflicted, `/api/awards/${conflictedAward.awardId}`, { id: conflictedAward.awardId })).status).toBe(404);
    expect((await call(listRoute, member, "/api/awards")).body.data.awards.map((a: { awardId: string }) => a.awardId)).toEqual([award.awardId]);
    expect((await call(listRoute, outsider, "/api/awards")).body.data.awards).toEqual([]);
  });
  it("refuses Suppliers and unauthenticated callers and rejects bad query values", async () => {
    const supplier = await loginAs("Supplier");
    expect((await call(listRoute, supplier, "/api/awards")).status).toBe(403);
    expect((await call(getRoute, supplier, "/api/awards/x", { id: "x" })).status).toBe(403);
    expect((await call(listRoute, null, "/api/awards")).status).toBe(401);
    const admin = await loginAs("Administrator");
    for (const q of ["status=Awarded", "limit=0", "limit=abc", "skip=-1", "tenderId=a%20b"]) expect((await call(listRoute, admin, `/api/awards?${q}`)).status).toBe(400);
  });
  it("pages within each caller's visible awards", async () => {
    const broker = await loginAs("Procurement Broker");
    const other = await loginAs("Procurement Broker");
    await seed(other);
    const a1 = await seed(broker);
    await seed(other);
    const a2 = await seed(broker);
    const page = async (q: string) => (await call(listRoute, broker, `/api/awards?${q}`)).body.data.awards.map((a: { awardId: string }) => a.awardId);
    expect((await page("limit=10")).sort()).toEqual([a1.awardId, a2.awardId].sort());
    expect(await page("limit=1")).toHaveLength(1);
    expect(await page("limit=1&skip=1")).toHaveLength(1);
    expect(await page("limit=1&skip=2")).toEqual([]);
  });
});

describe("award routes expose nothing else", () => {
  it("has the two read routes (GET only) plus exactly three POST-only decision routes (Stage 6C), and no create or award-tender route", () => {
    const root = join(__dirname, "..", "..", "src", "app", "api");
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else files.push(join(d, e.name)); } };
    walk(root);
    const awardRoutes = files.filter((f) => /\/awards(\/|$)/.test(f)).map((f) => f.slice(root.length)).sort();
    expect(awardRoutes).toEqual(["/awards/[id]/approve/route.ts", "/awards/[id]/reevaluation/route.ts", "/awards/[id]/reject/route.ts", "/awards/[id]/return/route.ts", "/awards/[id]/route.ts", "/awards/route.ts"]);
    for (const f of files.filter((x) => /\/awards\//.test(x))) {
      const decision = /\/awards\/\[id\]\/(approve|reject|return|reevaluation)\/route\.ts$/.test(f);
      expect(readFileSync(f, "utf8")).not.toMatch(decision ? /export (async )?function (GET|PUT|PATCH|DELETE)/ : /export (async )?function (POST|PUT|PATCH|DELETE)/);
    }
    // Stage 6F: the only reevaluation routes are the committee's POST start and the tender's GET list.
    expect(files.filter((f) => /endors|reevaluat|return-for/i.test(f)).map((f) => f.slice(root.length)).sort()).toEqual(["/awards/[id]/reevaluation/route.ts", "/tenders/[id]/reevaluations/route.ts"]);
  });
  it("no source outside the award module calls CreateAwardUseCase, and nothing sets a tender to Awarded or creates a contract from an award", () => {
    const src = join(__dirname, "..", "..", "src");
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else if (/\.tsx?$/.test(e.name)) files.push(join(d, e.name)); } };
    walk(src);
    const text = (f: string) => readFileSync(f, "utf8");
    expect(files.filter((f) => /CreateAwardUseCase/.test(text(f)) && !/usecases\/award\/|infrastructure\/container\.ts/.test(f))).toEqual([]);
    expect(files.filter((f) => /updateStatus\([^)]*"Awarded"/.test(text(f)))).toEqual([]);
    expect(files.filter((f) => /usecases\/contract\//.test(f)).filter((f) => !/CreateContractFromAwardUseCase\.ts$/.test(f)).filter((f) => /AwardRepository|entities\/Award"|CreateAwardUseCase/.test(text(f)))).toEqual([]);
    expect(files.filter((f) => /ValidateAwardApprovalAuthorityUseCase/.test(text(f)) && !/usecases\/award\/|infrastructure\/container\.ts/.test(f))).toEqual([]); // 6A authority policy still has no caller
  });
});

describe("Stage 6D: no alternate contract creation path", () => {
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  const sources = walk(join(process.cwd(), "src")).filter((f) => /\.tsx?$/.test(f));
  const text = (f: string) => readFileSync(f, "utf8");

  it("only CreateContractFromAwardUseCase calls Contract.create, and the administration use case has no creation operation", () => {
    expect(sources.filter((f) => /Contract\.create\(/.test(text(f))).map((f) => f.split("/").pop())).toEqual(["CreateContractFromAwardUseCase.ts"]);
    expect(text(sources.find((f) => /ContractAdministrationUseCase\.ts$/.test(f))!)).not.toMatch(/createContract\(|Contract\.create\(/);
  });
  it("the contract repositories are only written to (create) by that use case, and neither it nor the contract controller involves AI", () => {
    const creators = sources.filter((f) => /\bcontracts\.create\(/.test(text(f)));
    expect(creators.map((f) => f.split("/").pop())).toEqual(["CreateContractFromAwardUseCase.ts"]);
    expect(text(sources.find((f) => /CreateContractFromAwardUseCase\.ts$/.test(f))!)).not.toMatch(/AIService|ai\//i);
  });
});
