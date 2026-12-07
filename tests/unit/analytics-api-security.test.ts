import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as dashboardRoute } from "@/app/api/dashboard/route";
import { GET as exportRoute } from "@/app/api/reports/[id]/export/route";
import { GET as reportRoute } from "@/app/api/reports/[id]/route";
import { GET as listRoute } from "@/app/api/reports/route";
import { AnalyticsController } from "@/controllers/AnalyticsController";
import type { Container } from "@/infrastructure/container";
import { ProcurementAnalyticsUseCase } from "@/usecases/reporting/ProcurementAnalyticsUseCase";
import { installContainer } from "../support/authApiTestKit";
import { createDocumentWorld, type DocumentWorld } from "../support/inMemoryDocumentWorld";
import { RecordingAnalytics } from "../support/RecordingAnalytics";

// IN-MEMORY world (no MongoDB): the REAL routes, controller, authentication, authorization and analytics use case, over in-memory users/roles and a
// RECORDING FAKE analytics repository. Aggregation correctness against real MongoDB is in tests/integration/mongo-analytics.test.ts.
let w: DocumentWorld;
let repo: RecordingAnalytics;
beforeEach(async () => {
  w = await createDocumentWorld();
  repo = new RecordingAnalytics();
  const controller = new AnalyticsController(new ProcurementAnalyticsUseCase(w.authorize, repo, w.suppliers, () => w.clock.now), w.guard, w.options);
  installContainer({ authenticationController: w.authenticationController, analyticsController: controller } as unknown as Container);
});
afterEach(() => w.dispose());

const routes = (id = "tender-summary") => [
  (a: Parameters<DocumentWorld["call"]>[1]) => w.call(dashboardRoute, a, "GET", "/api/dashboard"),
  (a: Parameters<DocumentWorld["call"]>[1]) => w.call(listRoute, a, "GET", "/api/reports"),
  (a: Parameters<DocumentWorld["call"]>[1]) => w.call(reportRoute, a, "GET", `/api/reports/${id}`, { id }),
  (a: Parameters<DocumentWorld["call"]>[1]) => w.call(exportRoute, a, "GET", `/api/reports/${id}/export`, { id }),
];

describe("unauthenticated and forged access", () => {
  it("no cookie, a garbage cookie: 401 on every endpoint and the repository is never queried", async () => {
    for (const run of routes()) {
      expect((await run(null)).status).toBe(401);
      expect((await run({ cookie: "session=garbage", userId: "x" })).status).toBe(401);
    }
    expect(repo.calls).toEqual([]);
  });
  it("identity, role and scope in the query string or headers are ignored or rejected - they cannot widen access", async () => {
    const broker = await w.login("Procurement Broker");
    for (const extra of ["?brokerId=someone-else", "?role=Administrator", "?scope=all", "?userId=x"]) {
      const res = await w.call(dashboardRoute, broker, "GET", `/api/dashboard${extra}`, {}, undefined, { "X-User-Role": "Administrator", "X-User-Id": "x" });
      expect(res.status).toBe(400);
    }
    expect(repo.calls).toEqual([]);
    const ok = await w.call(dashboardRoute, broker, "GET", "/api/dashboard", {}, undefined, { "X-User-Role": "Administrator" });
    expect(ok.status).toBe(200);
    expect(repo.scopes.every((s) => s.kind === "broker" && s.brokerId === broker.userId)).toBe(true);
  });
  it("only GET exists: a state-changing method is not routed", async () => {
    const mod = (await import("@/app/api/dashboard/route")) as Record<string, unknown>;
    expect(Object.keys(mod).filter((k) => ["POST", "PUT", "PATCH", "DELETE"].includes(k))).toEqual([]);
  });
});

describe("scope by role through the real routes", () => {
  it("Administrator: all records, system-wide sections; Broker: own id; Committee: own evaluator id; Supplier: own supplier only", async () => {
    const scopeFor = async (role: Parameters<DocumentWorld["login"]>[0]) => { repo.scopes = []; const a = await w.login(role); const r = await w.call(dashboardRoute, a, "GET", "/api/dashboard"); expect(r.status).toBe(200); return { a, r, scopes: [...repo.scopes] }; };
    const admin = await scopeFor("Administrator");
    expect(admin.scopes.every((s) => s.kind === "all")).toBe(true);
    const broker = await scopeFor("Procurement Broker");
    expect(broker.scopes.every((s) => s.kind === "broker" && s.brokerId === broker.a.userId)).toBe(true);
    const member = await scopeFor("Evaluation Committee");
    expect(member.scopes.every((s) => s.kind === "committee" && s.evaluatorId === member.a.userId)).toBe(true);
    const supplier = await scopeFor("Supplier");
    expect(supplier.scopes.every((s) => s.kind === "supplier")).toBe(true);
    expect(supplier.r.json.data.sections).not.toContain("performance");
    expect(supplier.r.json.data.sections).not.toContain("awards");
    expect(supplier.r.json.data.sections).not.toContain("suppliers");
    expect(member.r.json.data.sections).not.toContain("contracts");
    expect(member.r.json.data.sections).not.toContain("performance");
  });
  it("a report the role may not run is 404 - identical to a nonexistent one - on the report and export routes, and nothing is queried", async () => {
    const supplier = await w.login("Supplier");
    repo.calls = [];
    for (const id of ["supplier-performance", "award-summary", "no-such-report"]) {
      const a = await w.call(reportRoute, supplier, "GET", `/api/reports/${id}`, { id });
      const b = await w.call(exportRoute, supplier, "GET", `/api/reports/${id}/export`, { id });
      expect([a.status, b.status]).toEqual([404, 404]);
      expect(a.json.error.code).toBe("REPORT_NOT_FOUND");
    }
    expect(repo.calls).toEqual([]);
  });
  it("the report list only names reports the role may run", async () => {
    const broker = await w.login("Procurement Broker");
    const supplier = await w.login("Supplier");
    const names = async (a: typeof broker) => (await w.call(listRoute, a, "GET", "/api/reports")).json.data.reports.map((r: { reportId: string }) => r.reportId);
    expect(await names(broker)).toContain("supplier-performance");
    expect(await names(supplier)).not.toContain("supplier-performance");
    expect(await names(supplier)).not.toContain("award-summary");
  });
});

describe("report:read gate through the real routes", () => {
  it("an Administrator or Committee member whose stored role lacks report:read is refused (403) on all four endpoints", async () => {
    for (const roleName of ["Administrator", "Evaluation Committee"] as const) {
      const actor = await w.login(roleName);
      const role = (await w.roles.findByName(roleName))!;
      await w.roles.update(role.roleId, { permissions: role.getPermissions().filter((p) => p !== "report:read") } as never);
      repo.calls = [];
      for (const run of routes()) expect((await run(actor)).status).toBe(403);
      expect(repo.calls).toEqual([]);
    }
  });
  it("a Broker (no report:read in the matrix) still works: own scope, not system-wide", async () => {
    const broker = await w.login("Procurement Broker");
    for (const run of routes()) expect((await run(broker)).status).toBe(200);
    expect(repo.scopes.every((s) => s.kind === "broker")).toBe(true);
  });
});

describe("CSV export API", () => {
  it("is a no-store attachment with nosniff, CRLF lines and no internal ids or secrets", async () => {
    const admin = await w.login("Administrator");
    const res = await w.call(exportRoute, admin, "GET", "/api/reports/tender-summary/export", { id: "tender-summary" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="[A-Za-z0-9._-]+"$/);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const text = new TextDecoder().decode(res.raw);
    expect(text).toContain("\r\n");
    expect(text).not.toMatch(/passwordHash|_id|storageKey|justification/i);
  });
});

describe("frontend API client against the REAL routes (in-memory world, no browser)", () => {
  it("the same api() helper the screens use: 401 without a session, data with one, 404 for a hidden report, and and the real server message is shown", async () => {
    const { api } = await import("@/presentation/shell/apiClient");
    const bridge = (actor: Parameters<DocumentWorld["call"]>[1]) => async (url: string): Promise<Response> => {
      const path = url.split("?")[0]!;
      const run = path === "/api/dashboard" ? w.call(dashboardRoute, actor, "GET", url)
        : path === "/api/reports" ? w.call(listRoute, actor, "GET", url)
          : w.call(reportRoute, actor, "GET", url, { id: path.split("/").pop()! });
      const r = await run;
      return new Response(JSON.stringify(r.json), { status: r.status, headers: { "Content-Type": "application/json" } });
    };
    expect(await api("GET", "/api/dashboard", undefined, bridge(null))).toMatchObject({ ok: false, status: 401, message: "Authentication is required." });
    const admin = await w.login("Administrator");
    expect(await api("GET", "/api/dashboard", undefined, bridge(admin))).toMatchObject({ ok: true });
    const supplier = await w.login("Supplier");
    expect(await api("GET", "/api/reports/supplier-performance", undefined, bridge(supplier))).toMatchObject({ ok: false, status: 404 });
    expect(await api("GET", "/api/reports/tender-summary", undefined, bridge(supplier))).toMatchObject({ ok: true });
  });
});
