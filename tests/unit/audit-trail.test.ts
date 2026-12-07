import { describe, expect, it } from "vitest";
import { AuditEvent } from "@/entities/AuditEvent";
import { AuditController } from "@/controllers/AuditController";
import { withAudit } from "@/controllers/auditing";
import { UnauthorizedAccessException } from "@/entities/exceptions";
import { AuditRecorder } from "@/usecases/audit/AuditRecorder";
import { AuditTrailUseCase } from "@/usecases/audit/AuditTrailUseCase";
import { InMemoryAuditRepository } from "../support/InMemoryAuditRepository";

const base = { actorUserId: "u1", actorName: "Ann", actorRole: "Administrator", action: "tender.publish", entityType: "tender", entityId: "t1", outcome: "Success" as const, occurredAt: new Date("2026-01-01T00:00:00Z") };
const silent = { logWarning: () => undefined };

describe("AuditEvent", () => {
  it("accepts a valid event and returns copies", () => {
    const e = AuditEvent.create({ ...base, eventId: "e1", details: { status: "Published" } });
    expect(e.toProps().details).toEqual({ status: "Published" });
    e.toProps().details.status = "x";
    expect(e.toProps().details.status).toBe("Published");
  });
  it.each([
    ["bad action", { action: "Publish Tender" }],
    ["bad outcome", { outcome: "Maybe" }],
    ["secret-looking key", { details: { password: "x" } }],
    ["token key", { details: { accessToken: "x" } }],
    ["object value", { details: { a: { b: 1 } } }],
    ["long value", { details: { a: "x".repeat(201) } }],
    ["bad date", { occurredAt: new Date("nope") }],
  ])("rejects %s", (_n, patch) => {
    expect(() => AuditEvent.create({ ...base, eventId: "e1", ...patch } as never)).toThrow();
  });
});

describe("AuditRecorder", () => {
  it("records, and never throws when the store fails or the event is invalid", async () => {
    const repo = new InMemoryAuditRepository();
    const warnings: unknown[] = [];
    const rec = new AuditRecorder(repo, { logWarning: (_m, c) => void warnings.push(c) });
    expect(await rec.record(base)).toBe("recorded");
    expect(await rec.record({ ...base, action: "BAD" })).toBe("failed");
    repo.failAppendWith = new Error("mongodb://admin:hunter2@db down");
    expect(await rec.record(base)).toBe("failed");
    expect(JSON.stringify(warnings)).not.toContain("hunter2");
    expect(repo.events).toHaveLength(1);
  });
});

describe("withAudit", () => {
  const response = (status: number, data?: unknown) => new Response(JSON.stringify({ success: status < 400, data }), { status });
  function setup(status: number, data?: unknown, authenticated = true) {
    const repo = new InMemoryAuditRepository();
    const calls: unknown[][] = [];
    class Fake {
      #secret = 1; // a private field: methods must still work through the wrapper
      async publish(...a: unknown[]) { calls.push(a); return this.#secret ? response(status, data) : response(500); }
      async create(...a: unknown[]) { calls.push(a); return response(status, data); }
      async login(...a: unknown[]) { calls.push(a); return response(status, data); }
      async read() { return response(200, {}); }
    }
    const sessions = { authenticate: async () => { if (!authenticated) throw new Error("no session"); return { userId: "u1", fullName: "Ann", roleName: "Administrator" } as never; } };
    const wrapped = withAudit(new Fake(), {
      publish: { action: "tender.publish", entityType: "tender", idArg: 0 },
      create: { action: "tender.create", entityType: "tender", idFrom: "tender.tenderId", detailsFrom: { status: "tender.status", leak: "tender.secretField" } },
      login: { action: "auth.login", entityType: "user", actorFromResponse: true, idFrom: "user.userId" },
    }, { recorder: new AuditRecorder(repo, silent), sessions: sessions as never, now: () => new Date("2026-01-01T00:00:00Z") });
    return { wrapped, repo, calls };
  }
  const req = () => new Request("https://x.test/api");

  it("records success with the actor from the session and the id from the path", async () => {
    const { wrapped, repo, calls } = setup(200);
    const res = await wrapped.publish(req(), "t9");
    expect(res.status).toBe(200);
    expect(calls[0]?.[1]).toBe("t9");
    expect(repo.events[0]?.toProps()).toMatchObject({ actorUserId: "u1", actorName: "Ann", actorRole: "Administrator", action: "tender.publish", entityId: "t9", outcome: "Success" });
  });
  it("reads the id and named scalar details from the response, and leaves the body readable", async () => {
    const { wrapped, repo } = setup(201, { tender: { tenderId: "t1", status: "Draft", secretField: { nested: true } } });
    const res = await wrapped.create(req());
    expect((await res.json()).data.tender.tenderId).toBe("t1");
    expect(repo.events[0]?.toProps()).toMatchObject({ entityId: "t1", details: { status: "Draft" } });
  });
  it("records denials, skips validation/not-found, records server failures", async () => {
    for (const [status, expected] of [[403, "Denied"], [401, "Denied"], [429, "Denied"], [500, "Failed"]] as const) {
      const { wrapped, repo } = setup(status);
      await wrapped.publish(req(), "t1");
      expect(repo.events[0]?.outcome).toBe(expected);
    }
    for (const status of [400, 404, 409, 422]) {
      const { wrapped, repo } = setup(status);
      await wrapped.publish(req(), "t1");
      expect(repo.events).toHaveLength(0);
    }
  });
  it("attributes a login to the user in the response, and a failed login to nobody", async () => {
    const ok = setup(200, { user: { userId: "u7", fullName: "Bob", roleName: "Supplier" } }, false);
    await ok.wrapped.login(req());
    expect(ok.repo.events[0]?.toProps()).toMatchObject({ actorUserId: "u7", actorRole: "Supplier", entityId: "u7", outcome: "Success" });
    const bad = setup(401, undefined, false);
    await bad.wrapped.login(req());
    expect(bad.repo.events[0]?.toProps()).toMatchObject({ actorUserId: null, outcome: "Denied", entityId: null });
  });
  it("records an unauthenticated refusal with no actor, never breaks the response when the audit store fails, and leaves unplanned methods alone", async () => {
    const { wrapped, repo } = setup(401, undefined, false);
    expect((await wrapped.publish(req(), "t1")).status).toBe(401);
    expect(repo.events[0]?.toProps().actorUserId).toBeNull();
    const failing = setup(200);
    failing.repo.failAppendWith = new Error("down");
    expect((await failing.wrapped.publish(req(), "t1")).status).toBe(200);
    expect((await failing.wrapped.read()).status).toBe(200);
    expect(failing.repo.events).toHaveLength(0);
  });
});

describe("withAudit: a slow audit store", () => {
  it("never holds a response up for longer than maxWaitMs", async () => {
    const slow = { record: () => new Promise<"recorded">((r) => setTimeout(() => r("recorded"), 5000)) };
    const wrapped = withAudit({ go: async (...args: unknown[]) => new Response(String(args.length), { status: 200 }) }, { go: { action: "a.b", entityType: "x" } },
      { recorder: slow, sessions: { authenticate: async () => { throw new Error("no"); } } as never, maxWaitMs: 50 });
    const started = Date.now();
    expect((await wrapped.go(new Request("https://x.test/"))).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("AuditController / AuditTrailUseCase", () => {
  async function world(admin: boolean) {
    const repo = new InMemoryAuditRepository();
    for (let i = 0; i < 30; i += 1) await repo.append(AuditEvent.create({ ...base, eventId: `e${i}`, outcome: i % 2 ? "Denied" : "Success", occurredAt: new Date(Date.UTC(2026, 0, 1, 0, i)) }));
    const authorize = { execute: async () => { if (!admin) throw new UnauthorizedAccessException(); return {} as never; } };
    const guard = { requireAuthenticated: async (r: Request) => { if (!r.headers.get("cookie")) throw Object.assign(new Error("x"), { code: "AUTHENTICATION_REQUIRED" }); return { userId: "u1" }; } };
    const controller = new AuditController(new AuditTrailUseCase(authorize as never, repo), guard as never, { logger: { logError: () => undefined } } as never);
    const get = (qs = "", cookie = true) => controller.list(new Request(`https://x.test/api/audit-events${qs}`, { headers: cookie ? { cookie: "s=1" } : {} }));
    return { get };
  }
  it("lists newest first with paging and filters", async () => {
    const { get } = await world(true);
    const body = (await (await get("?limit=10&skip=5&outcome=Denied")).json()).data;
    expect(body.total).toBe(15);
    expect(body.events).toHaveLength(10);
    expect(body.events.every((e: { outcome: string }) => e.outcome === "Denied")).toBe(true);
    const t = body.events.map((e: { occurredAt: string }) => e.occurredAt);
    expect([...t].sort().reverse()).toEqual(t);
    expect(body.events[0]).not.toHaveProperty("password");
  });
  it("refuses a non-administrator (403), an anonymous caller, bad filters and unknown parameters", async () => {
    expect((await (await world(false)).get()).status).toBe(403);
    const { get } = await world(true);
    expect((await get("", false)).status).toBeGreaterThanOrEqual(400);
    for (const qs of ["?limit=0", "?limit=101", "?outcome=Maybe", "?from=nope", "?bogus=1", "?from=2026-02-01&to=2026-01-01", "?action=A%20B"]) expect((await get(qs)).status, qs).toBe(400);
  });
});
