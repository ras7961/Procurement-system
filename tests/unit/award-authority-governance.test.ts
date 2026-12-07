import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listRoute, POST as assignRoute } from "@/app/api/authority-assignments/route";
import { POST as revokeRoute } from "@/app/api/authority-assignments/[id]/revoke/route";
import { DuplicateSupplierAffiliationException, InvalidSupplierAffiliationException, UnauthorizedAccessException } from "@/entities/exceptions";
import { User } from "@/entities/User";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { ConfiguredAwardAuthorityPolicy } from "@/services/ConfiguredAwardAuthorityPolicy";
import { generateId } from "@/shared/utilities/uuid";
import { addUser, buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { TENDER_NOW, catchAsyncError } from "../support/fixtures";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
interface Actor { cookie: string; userId: string }
const PASSWORD = "correct horse battery";
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let counter = 0;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

async function loginAs(roleName: RoleName, status: "Active" | "Inactive" = "Active"): Promise<Actor> {
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const response = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  if (status === "Inactive") await world.users.updateStatus(user.userId, "Inactive");
  return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function post(handler: (r: Request, c: never) => Promise<Response>, actor: Actor | null, path: string, body: unknown, params: Record<string, string> = {}, origin = APP_ORIGIN): Promise<{ status: number; body: any; headers: Headers }> {
  const res = await handler(new Request(`${APP_ORIGIN}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...(actor ? { Cookie: actor.cookie } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve(params) } as never);
  return { status: res.status, body: JSON.parse(await res.text()), headers: res.headers };
}
const assign = (actor: Actor | null, body: unknown, origin?: string) => post(assignRoute, actor, "/api/authority-assignments", body, {}, origin);
const revoke = (actor: Actor | null, id: string, body: unknown = { reason: "No longer responsible." }) => post(revokeRoute, actor, `/api/authority-assignments/${id}/revoke`, body, { id });
/** Names exactly these users as authority administrators (the supported configuration mechanism); an empty call restores the CLOSED default. */
const configure = (...ids: string[]) => { world.authorityPolicy.current = new ConfiguredAwardAuthorityPolicy(ids); };
async function tender() { world.clock.now = TENDER_NOW; return (await buildAwardScenario(world as unknown as ScenarioRepos)).tenderId; }
const stored = async (tenderId: string) => world.authorities.findAll({ tenderId });

describe("authority administration is CLOSED until the institution names the people who may do it", () => {
  it("refuses assignment and revocation for everyone, Administrator included, when nothing is configured; nothing is stored", async () => {
    configure();
    const admin = await loginAs("Administrator");
    const official = await loginAs("Evaluation Committee");
    const tenderId = await tender();
    for (const role of ["Administrator", "Procurement Broker", "Evaluation Committee", "Supplier"] as RoleName[]) {
      const r = await assign(await loginAs(role), { userId: official.userId, tenderId });
      expect(r.status).toBe(403);
      expect(r.headers.get("cache-control")).toMatch(/no-store/);
    }
    expect(await stored(tenderId)).toHaveLength(0);
    configure(admin.userId);
    const made = await assign(admin, { userId: official.userId, tenderId });
    expect(made.status).toBe(201);
    configure(); // closed again
    expect((await revoke(admin, made.body.data.authority.authorityId)).status).toBe(403);
    expect((await world.authorities.findById(made.body.data.authority.authorityId))!.status).toBe("Active");
  });
  it("is people-based, not role-based: an Administrator who is not named is refused, and a named Broker is allowed", async () => {
    const named = await loginAs("Procurement Broker");
    const otherAdmin = await loginAs("Administrator");
    const official = await loginAs("Evaluation Committee");
    const tenderId = await tender();
    configure(named.userId);
    expect((await assign(otherAdmin, { userId: official.userId, tenderId })).status).toBe(403);
    expect((await assign(named, { userId: official.userId, tenderId })).status).toBe(201);
  });
  it("a named Supplier account is still refused, an authority holder cannot assign (unless named), and an unnamed user cannot revoke", async () => {
    const supplier = await loginAs("Supplier");
    const holder = await loginAs("Evaluation Committee");
    const admin = await loginAs("Administrator");
    const target = await loginAs("Evaluation Committee");
    const tenderId = await tender();
    configure(supplier.userId, admin.userId);
    expect((await assign(supplier, { userId: target.userId, tenderId })).status).toBe(403);
    const made = await assign(admin, { userId: holder.userId, tenderId });
    expect(made.status).toBe(201);
    expect((await assign(holder, { userId: target.userId, tenderId })).status).toBe(403);
    expect((await revoke(holder, made.body.data.authority.authorityId)).status).toBe(403);
    expect((await revoke(supplier, made.body.data.authority.authorityId)).status).toBe(403);
  });
  it("uses the session identity only: an unauthenticated call is 401, and actor / assignedBy / status / scope fields are rejected", async () => {
    const admin = await loginAs("Administrator");
    const official = await loginAs("Evaluation Committee");
    const tenderId = await tender();
    configure(admin.userId);
    expect((await assign(null, { userId: official.userId, tenderId })).status).toBe(401);
    for (const extra of [{ assignedBy: "x" }, { actingUserId: "x" }, { status: "Active" }, { scope: "all" }, { organizationId: "o" }, { authorityId: "a" }]) {
      expect((await assign(admin, { userId: official.userId, tenderId, ...extra })).status).toBe(400);
    }
    for (const bad of [{}, { userId: official.userId }, { tenderId }, { userId: 5, tenderId }, { userId: official.userId, tenderId, expiresAt: "not a date" }]) expect((await assign(admin, bad)).status).toBe(400);
    expect(await stored(tenderId)).toHaveLength(0);
    const made = await assign(admin, { userId: official.userId, tenderId });
    expect(made.body.data.authority).toMatchObject({ assignedBy: admin.userId, userId: official.userId, scope: { type: "Tender", tenderId }, events: [{ type: "Assigned", by: admin.userId, targetUserId: official.userId }] });
  });
  it("applies the same-origin (CSRF) check to assignment and revocation", async () => {
    const admin = await loginAs("Administrator");
    const official = await loginAs("Evaluation Committee");
    const tenderId = await tender();
    configure(admin.userId);
    expect((await assign(admin, { userId: official.userId, tenderId }, "https://evil.example")).status).toBeGreaterThanOrEqual(400);
    expect(await stored(tenderId)).toHaveLength(0);
    const made = await assign(admin, { userId: official.userId, tenderId });
    const r = await post(revokeRoute, admin, `/api/authority-assignments/${made.body.data.authority.authorityId}/revoke`, { reason: "x" }, { id: made.body.data.authority.authorityId }, "https://evil.example");
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect((await world.authorities.findById(made.body.data.authority.authorityId))!.status).toBe("Active");
  });
});

describe("assignment rules", () => {
  it("refuses self-assignment, Supplier targets, inactive targets, unknown users and tenders, and past expiries", async () => {
    const admin = await loginAs("Administrator");
    configure(admin.userId);
    const tenderId = await tender();
    const refused = async (body: unknown) => { const r = await assign(admin, body); expect([r.status, r.body.error?.code]).toEqual([400, "INVALID_AWARD_AUTHORITY_DATA"]); };
    await refused({ userId: admin.userId, tenderId }); // self-assignment, even for a named administrator
    await refused({ userId: (await loginAs("Supplier")).userId, tenderId });
    await refused({ userId: (await loginAs("Evaluation Committee", "Inactive")).userId, tenderId });
    await refused({ userId: "no-such-user", tenderId });
    const ok = await loginAs("Evaluation Committee");
    await refused({ userId: ok.userId, tenderId: "no-such-tender" }); // outside the supported tender scope
    await refused({ userId: ok.userId, tenderId, expiresAt: new Date(TENDER_NOW.getTime() - 1000).toISOString() });
    expect(await stored(tenderId)).toHaveLength(0);
  });
  it("refuses a duplicate active assignment (409), including one that has expired but was not revoked", async () => {
    const admin = await loginAs("Administrator");
    configure(admin.userId);
    const tenderId = await tender();
    const official = await loginAs("Evaluation Committee");
    const first = await assign(admin, { userId: official.userId, tenderId, expiresAt: new Date(TENDER_NOW.getTime() + 3_600_000).toISOString() });
    expect(first.status).toBe(201);
    expect((await assign(admin, { userId: official.userId, tenderId })).status).toBe(409);
    world.clock.now = new Date(TENDER_NOW.getTime() + 2 * 3_600_000);
    expect((await assign(admin, { userId: official.userId, tenderId })).status).toBe(409);
    expect((await revoke(admin, first.body.data.authority.authorityId)).status).toBe(200);
    expect((await assign(admin, { userId: official.userId, tenderId })).status).toBe(201); // fine once revoked
    world.clock.now = TENDER_NOW;
  });
  it("two simultaneous assignments of the same official produce exactly one active authority", async () => {
    const admin = await loginAs("Administrator");
    configure(admin.userId);
    const tenderId = await tender();
    const official = await loginAs("Evaluation Committee");
    const results = await Promise.all([assign(admin, { userId: official.userId, tenderId }), assign(admin, { userId: official.userId, tenderId })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stored(tenderId)).toHaveLength(1);
  });
});

describe("revocation and expiry are effective for award decisions", () => {
  it("an assigned official can decide; once revoked, or once expired, they cannot (checked at decision time)", async () => {
    const admin = await loginAs("Administrator");
    configure(admin.userId);
    for (const how of ["revoked", "expired"] as const) {
      world.clock.now = TENDER_NOW;
      const s = await buildAwardScenario(world as unknown as ScenarioRepos);
      const award = await world.prepareAward.prepare(s.tenderId);
      const official = await loginAs("Evaluation Committee");
      const made = await assign(admin, { userId: official.userId, tenderId: s.tenderId, expiresAt: new Date(TENDER_NOW.getTime() + 3_600_000).toISOString() });
      expect(made.status).toBe(201);
      if (how === "revoked") {
        const r = await revoke(admin, made.body.data.authority.authorityId, { reason: "Conflict found." });
        expect(r.body.data.authority).toMatchObject({ status: "Revoked", revocationReason: "Conflict found.", revokedBy: admin.userId, events: [{ type: "Assigned" }, { type: "Revoked", by: admin.userId, reason: "Conflict found." }] });
        expect((await revoke(admin, made.body.data.authority.authorityId)).status).toBe(409); // once only
      } else world.clock.now = new Date(TENDER_NOW.getTime() + 2 * 3_600_000);
      expect(await catchAsyncError(() => world.decideAward.approve({ actingUserId: official.userId, awardId: award.awardId, justification: "x" }))).toMatchObject({ code: "AWARD_AUTHORITY_DENIED" });
      expect((await world.tenders.findById(s.tenderId))!.status).toBe("Closed");
    }
    world.clock.now = TENDER_NOW;
  });
  it("revocation needs a reason, an existing authority and the policy", async () => {
    const admin = await loginAs("Administrator");
    configure(admin.userId);
    const tenderId = await tender();
    const official = await loginAs("Evaluation Committee");
    const made = await assign(admin, { userId: official.userId, tenderId });
    const id = made.body.data.authority.authorityId as string;
    for (const bad of [{}, { reason: "" }, { reason: "x".repeat(1001) }, { reason: "ok", revokedBy: "x" }]) expect((await revoke(admin, id, bad)).status).toBe(400);
    expect((await revoke(admin, "no-such-authority")).status).toBe(404);
    expect((await world.authorities.findById(id))!.status).toBe("Active");
  });
});

describe("access to authority records and the policy configuration", () => {
  it("reading records still needs user:manage: a named non-Administrator, a Broker, a holder and a Supplier cannot list them", async () => {
    const admin = await loginAs("Administrator");
    const broker = await loginAs("Procurement Broker");
    configure(admin.userId, broker.userId);
    const read = async (actor: Actor | null) => (await listRoute(new Request(`${APP_ORIGIN}/api/authority-assignments`, { headers: { Origin: APP_ORIGIN, ...(actor ? { Cookie: actor.cookie } : {}) } }))).status;
    expect(await read(admin)).toBe(200);
    for (const actor of [broker, await loginAs("Supplier"), await loginAs("Evaluation Committee")]) expect(await read(actor)).toBe(403);
    expect(await read(null)).toBe(401);
  });
  it("the policy refuses everyone when the configuration is missing, empty, malformed, too long or unreadable (it never throws)", () => {
    const base = { NODE_ENV: "test", MONGODB_URI: "mongodb://127.0.0.1:27017", MONGODB_DB_NAME: "x" };
    const ids = (env: Record<string, string | undefined>) => new EnvironmentConfiguration({ ...base, ...env } as never).getAwardAuthorityAdministratorIds();
    expect(ids({})).toEqual([]);
    expect(ids({ AWARD_AUTHORITY_ADMIN_USER_IDS: "" })).toEqual([]);
    expect(ids({ AWARD_AUTHORITY_ADMIN_USER_IDS: "   " })).toEqual([]);
    expect(ids({ AWARD_AUTHORITY_ADMIN_USER_IDS: "u1, u 2" })).toEqual([]); // ANY bad entry closes the whole list
    expect(ids({ AWARD_AUTHORITY_ADMIN_USER_IDS: "u1,,u2" })).toEqual([]);
    expect(ids({ AWARD_AUTHORITY_ADMIN_USER_IDS: Array.from({ length: 21 }, (_, i) => `u${i}`).join(",") })).toEqual([]);
    expect(new EnvironmentConfiguration({ NODE_ENV: "test" } as never).getAwardAuthorityAdministratorIds()).toEqual([]); // invalid configuration: closed, not a crash
    expect(ids({ AWARD_AUTHORITY_ADMIN_USER_IDS: " u1 , u2,u1 " })).toEqual(["u1", "u2"]);
  });
  it("ConfiguredAwardAuthorityPolicy: empty list = nobody; only named users; never a Supplier; the role never matters", async () => {
    expect(await new ConfiguredAwardAuthorityPolicy([]).canAdministerAuthority({ userId: "u", roleName: "Administrator" })).toBe(false);
    const p = new ConfiguredAwardAuthorityPolicy(["u1"]);
    expect(await p.canAdministerAuthority({ userId: "u1", roleName: "Evaluation Committee" })).toBe(true);
    expect(await p.canAdministerAuthority({ userId: "u1", roleName: "Supplier" })).toBe(false);
    expect(await p.canAdministerAuthority({ userId: "u2", roleName: "Administrator" })).toBe(false);
    expect(await p.canAdministerAuthority(undefined as never)).toBe(false);
  });
});

describe("supplier affiliation register (internal use case, same closed policy)", () => {
  it("is closed by default; once the person is named it records an affiliation for a user of any role and refuses duplicates and unknown targets", async () => {
    const admin = await addUser(world, "Administrator");
    const affiliate = await addUser(world, "Procurement Broker");
    const s = await buildAwardScenario(world as unknown as ScenarioRepos);
    const input = { actingUserId: admin.userId, userId: affiliate.userId, supplierId: s.supplier.supplierId, basis: "Shareholder" };
    configure();
    expect(await catchAsyncError(() => world.recordAffiliation.execute(input))).toBeInstanceOf(UnauthorizedAccessException);
    expect(await world.affiliations.findByUserId(affiliate.userId)).toHaveLength(0);
    configure(admin.userId);
    expect(await world.recordAffiliation.execute(input)).toMatchObject({ userId: affiliate.userId, supplierId: s.supplier.supplierId, recordedBy: admin.userId, basis: "Shareholder" });
    expect(await catchAsyncError(() => world.recordAffiliation.execute(input))).toBeInstanceOf(DuplicateSupplierAffiliationException);
    for (const bad of [{ userId: "ghost" }, { supplierId: "ghost" }, { basis: "" }, { userId: "" }]) expect(await catchAsyncError(() => world.recordAffiliation.execute({ ...input, ...bad }))).toBeInstanceOf(InvalidSupplierAffiliationException);
    expect(await world.affiliations.findByUserId(affiliate.userId)).toHaveLength(1);
  });
});
