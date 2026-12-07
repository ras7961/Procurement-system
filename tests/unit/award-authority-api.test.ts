import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listRoute } from "@/app/api/authority-assignments/route";
import { GET as getRoute } from "@/app/api/authority-assignments/[id]/route";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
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
async function call(handler: (r: Request, c: never) => Promise<Response>, actor: Actor | null, path: string, params: Record<string, string> = {}, method = "GET"): Promise<{ status: number; body: any; headers: Headers }> {
  const res = await handler(new Request(`${APP_ORIGIN}${path}`, { method, headers: { Origin: APP_ORIGIN, ...(actor ? { Cookie: actor.cookie } : {}) } }), { params: Promise.resolve(params) } as never);
  return { status: res.status, body: JSON.parse(await res.text()), headers: res.headers };
}

describe("award authority API (read-only)", () => {
  it("lets only the Administrator (user:manage) list and read authorities, with no-store caching and the audit events", async () => {
    const admin = await loginAs("Administrator");
    const row = AwardApprovalAuthority.assign({ authorityId: generateId(), userId: "official-1", tenderId: "tender-1", assignedBy: admin.userId, now: TENDER_NOW, expiresAt: new Date(TENDER_NOW.getTime() + 86_400_000) });
    await world.authorities.create(row);
    world.clock.now = TENDER_NOW;
    const listed = await call(listRoute, admin, "/api/authority-assignments?tenderId=tender-1");
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toMatch(/no-store/);
    expect(listed.body.data.authorities).toHaveLength(1);
    const one = await call(getRoute, admin, `/api/authority-assignments/${row.authorityId}`, { id: row.authorityId });
    expect(one.body.data.authority).toMatchObject({ status: "Active", effective: true, events: [{ type: "Assigned", by: admin.userId, targetUserId: "official-1" }] });
    expect((await call(getRoute, admin, "/api/authority-assignments/none", { id: "none" })).status).toBe(404);
  });
  it("refuses every other role and unauthenticated callers, and rejects bad query values", async () => {
    for (const role of ["Procurement Broker", "Supplier", "Evaluation Committee"] as RoleName[]) {
      expect((await call(listRoute, await loginAs(role), "/api/authority-assignments")).status).toBe(403);
    }
    expect((await call(listRoute, null, "/api/authority-assignments")).status).toBe(401);
    const admin = await loginAs("Administrator");
    for (const q of ["status=Bogus", "limit=0", "limit=abc", "skip=-1", "userId=a%20b"]) expect((await call(listRoute, admin, `/api/authority-assignments?${q}`)).status).toBe(400);
  });
  it("exposes the two read routes plus (Stage 6E) only POST assign and POST revoke: no PUT/PATCH/DELETE, no award-decision or conflict-query route", () => {
    const root = join(__dirname, "..", "..", "src", "app", "api");
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else files.push(join(d, e.name)); } };
    walk(root);
    expect(files.filter((f) => /authority-assignments/.test(f)).map((f) => f.slice(root.length)).sort()).toEqual(["/authority-assignments/[id]/revoke/route.ts", "/authority-assignments/[id]/route.ts", "/authority-assignments/route.ts"]);
    for (const f of files.filter((x) => /authority-assignments/.test(x))) expect(readFileSync(f, "utf8")).not.toMatch(/export (async )?function (PUT|PATCH|DELETE)/);
    expect(readFileSync(join(root, "authority-assignments", "[id]", "route.ts"), "utf8")).not.toMatch(/export (async )?function POST/);
    expect(files.filter((f) => /affiliation|conflict/i.test(f))).toEqual([]);
    expect(existsSync(join(root, "tenders", "[id]", "award"))).toBe(false);
  });
});

describe("Stage 6A leaves the contract gate and tender lifecycle alone", () => {
  it("no source file outside the authority module calls the validator, and nothing sets a tender to Awarded", () => {
    const src = join(__dirname, "..", "..", "src");
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else if (/\.tsx?$/.test(e.name)) files.push(join(d, e.name)); } };
    walk(src);
    const users = files.filter((f) => /ValidateAwardApprovalAuthorityUseCase/.test(readFileSync(f, "utf8")) && !/usecases\/award\/|infrastructure\/container\.ts/.test(f));
    expect(users).toEqual([]);
    expect(files.filter((f) => /updateStatus\([^)]*"Awarded"/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
