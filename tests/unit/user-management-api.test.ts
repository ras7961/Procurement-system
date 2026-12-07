import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as rolesRoute } from "@/app/api/roles/route";
import { PATCH as statusRoute } from "@/app/api/users/[id]/status/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/users/route";
import { UserManagementController } from "@/controllers/UserManagementController";
import { User } from "@/entities/User";
import type { Container } from "@/infrastructure/container";
import { CreateUserAccountUseCase } from "@/usecases/authentication/CreateUserAccountUseCase";
import { UserManagementUseCase } from "@/usecases/user/UserManagementUseCase";
import { generateId } from "@/shared/utilities/uuid";
import { installContainer } from "../support/authApiTestKit";
import { createDocumentWorld, type DocumentWorld } from "../support/inMemoryDocumentWorld";

// IN-MEMORY world (no MongoDB): the REAL routes, controller, authentication, authorization and use cases over in-memory users and roles.
let w: DocumentWorld;
beforeEach(async () => {
  w = await createDocumentWorld();
  const controller = new UserManagementController(new UserManagementUseCase(w.authorize, w.users, w.roles), new CreateUserAccountUseCase(w.users, w.roles, w.passwords), w.guard, w.options as never);
  installContainer({ authenticationController: w.authenticationController, userManagementController: controller } as unknown as Container);
});
afterEach(() => w.dispose());

const pending = async (email: string, roleName: "Supplier" | "Procurement Broker" = "Supplier") => {
  const role = (await w.roles.findByName(roleName))!;
  return w.users.create(User.restore({ userId: generateId(), fullName: "Pat Pending", email, passwordHash: await w.passwords.hash("correct horse battery"), roleId: role.roleId, status: "Pending", createdAt: new Date() }));
};
const patch = (a: Parameters<DocumentWorld["call"]>[1], id: string, body: unknown, headers?: Record<string, string>) => w.call(statusRoute, a, "PATCH", `/api/users/${id}/status`, { id }, body as object, headers);

describe("access", () => {
  it("only an authenticated Administrator may list users, change status, create accounts or read roles; others get 401/403 and nothing changes", async () => {
    const target = await pending("t1@example.com");
    for (const role of ["Procurement Broker", "Supplier", "Evaluation Committee"] as const) {
      const a = await w.login(role);
      expect((await w.call(listRoute, a, "GET", "/api/users")).status).toBe(403);
      expect((await w.call(rolesRoute, a, "GET", "/api/roles")).status).toBe(403);
      expect((await patch(a, target.userId, { status: "Active" })).status).toBe(403);
      expect((await w.call(createRoute, a, "POST", "/api/users", {}, { fullName: "X", email: "x@example.com", password: "long enough pw", roleName: "Supplier" })).status).toBe(403);
    }
    expect((await w.call(listRoute, null, "GET", "/api/users")).status).toBe(401);
    expect((await patch(null, target.userId, { status: "Active" })).status).toBe(401);
    expect((await w.users.findById(target.userId))!.status).toBe("Pending");
  });
  it("a cross-site origin cannot change state", async () => {
    const admin = await w.login("Administrator");
    const target = await pending("t2@example.com");
    expect((await patch(admin, target.userId, { status: "Active" }, { Origin: "https://evil.example" })).status).toBeGreaterThanOrEqual(400);
    expect((await w.users.findById(target.userId))!.status).toBe("Pending");
  });
});

describe("administrator operations", () => {
  it("lists with filters and search, never returns password hashes, and caps the page", async () => {
    const admin = await w.login("Administrator");
    await pending("alice@example.com"); await pending("bob@example.com", "Procurement Broker");
    const all = await w.call(listRoute, admin, "GET", "/api/users?limit=2");
    expect(all.status).toBe(200); expect(all.json.data.users).toHaveLength(2); expect(all.json.data.total).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(all.json)).not.toMatch(/passwordHash|\$2[aby]\$|argon/i);
    expect((await w.call(listRoute, admin, "GET", "/api/users?status=Pending&search=ALICE")).json.data.users.map((u: { email: string }) => u.email)).toEqual(["alice@example.com"]);
    expect((await w.call(listRoute, admin, "GET", "/api/users?roleName=Procurement%20Broker&status=Pending")).json.data.users).toHaveLength(1);
    for (const bad of ["?limit=1000", "?status=Bogus", "?roleName=Root", "?role=Administrator", "?skip=-1"]) expect((await w.call(listRoute, admin, "GET", `/api/users${bad}`)).status).toBe(400);
  });
  it("approves a Pending account (it can then log in) and follows the entity's transition rules", async () => {
    const admin = await w.login("Administrator");
    const t = await pending("carol@example.com");
    expect((await patch(admin, t.userId, { status: "Active" })).json.data.user.status).toBe("Active");
    expect((await patch(admin, t.userId, { status: "Suspended" })).json.data.user.status).toBe("Suspended");
    expect((await patch(admin, t.userId, { status: "Pending" })).status).toBe(409);
    expect((await patch(admin, t.userId, { status: "Active" })).json.data.user.status).toBe("Active");
    expect((await patch(admin, t.userId, { status: "Inactive" })).json.data.user.status).toBe("Inactive");
    expect((await patch(admin, "no-such-user", { status: "Active" })).status).toBe(404);
  });
  it("refuses to change the administrator's own account or any Administrator account; body cannot smuggle role or userId", async () => {
    const admin = await w.login("Administrator");
    const other = await w.login("Administrator");
    expect((await patch(admin, admin.userId, { status: "Inactive" })).status).toBe(403);
    expect((await patch(admin, other.userId, { status: "Inactive" })).status).toBe(403);
    expect((await w.users.findById(other.userId))!.status).toBe("Active");
    const t = await pending("dave@example.com");
    for (const body of [{ status: "Active", roleName: "Administrator" }, { status: "Active", roleId: "x" }, { status: "Active", userId: admin.userId }, {}]) expect((await patch(admin, t.userId, body)).status).toBe(400);
    expect((await w.users.findById(t.userId))!.status).toBe("Pending");
  });
  it("creates accounts only with the existing non-administrator roles (status Active), rejects duplicates and weak passwords", async () => {
    const admin = await w.login("Administrator");
    const make = (over: object) => w.call(createRoute, admin, "POST", "/api/users", {}, { fullName: "New Person", email: "new@example.com", password: "a long enough password", roleName: "Evaluation Committee", ...over });
    const ok = await make({}); expect(ok.status).toBe(201); expect(ok.json.data.user.status).toBe("Active"); expect(ok.json.data.user.roleName).toBe("Evaluation Committee");
    expect(JSON.stringify(ok.json)).not.toMatch(/passwordHash/);
    expect((await make({})).status).toBeGreaterThanOrEqual(400);
    expect((await make({ email: "e2@example.com", roleName: "Administrator" })).status).toBeGreaterThanOrEqual(400);
    expect((await make({ email: "e3@example.com", password: "short" })).status).toBeGreaterThanOrEqual(400);
    expect((await make({ email: "e4@example.com", status: "Active" })).status).toBe(400);
  });
  it("roles are read-only and list the four approved roles", async () => {
    const admin = await w.login("Administrator");
    const r = await w.call(rolesRoute, admin, "GET", "/api/roles");
    expect(r.json.data.roles.map((x: { roleName: string }) => x.roleName)).toEqual(["Administrator", "Evaluation Committee", "Procurement Broker", "Supplier"]);
    const mod = (await import("@/app/api/roles/route")) as Record<string, unknown>;
    expect(Object.keys(mod).filter((k) => ["POST", "PUT", "PATCH", "DELETE"].includes(k))).toEqual([]);
  });
});
