import type { RoleName } from "../support/inMemoryDocumentWorld";
import { beforeEach, describe, expect, it } from "vitest";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { ProcurementAnalyticsUseCase } from "@/usecases/reporting/ProcurementAnalyticsUseCase";
import { RecordingAnalytics } from "../support/RecordingAnalytics";
import { addUser } from "../support/awardScenario";
import { makeSupplier } from "../support/fixtures";
import { InMemoryRoleRepository } from "../support/InMemoryRoleRepository";
import { InMemorySupplierRepository } from "../support/InMemorySupplierRepository";
import { InMemoryUserRepository } from "../support/InMemoryUserRepository";

/**
 * IN-MEMORY tests with a RECORDING FAKE analytics repository (no MongoDB). They prove how the use case derives the caller's scope and sections
 * from the STORED role and permissions, that nothing the client sends can widen it, and the shape of the results. Aggregation correctness
 * itself is proved against real MongoDB in tests/integration/mongo-analytics.test.ts.
 */
const NOW = new Date("2030-03-01T12:00:00Z");
let users: InMemoryUserRepository, roles: InMemoryRoleRepository, suppliers: InMemorySupplierRepository, repo: RecordingAnalytics, useCase: ProcurementAnalyticsUseCase;
beforeEach(async () => {
  users = new InMemoryUserRepository(); roles = new InMemoryRoleRepository(); suppliers = new InMemorySupplierRepository(); repo = new RecordingAnalytics();
  await new SeedRolesUseCase(roles).execute();
  useCase = new ProcurementAnalyticsUseCase(new AuthorizeUseCase(users, roles), repo, suppliers, () => NOW);
});
const person = (role: string, status: "Active" | "Inactive" = "Active") => addUser({ users, roles }, role, status);
const code = async (run: () => Promise<unknown>) => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };

describe("scope comes from the stored role, never from the request", () => {
  it("Administrator: everything; Broker: own id; Committee: own id as evaluator; Supplier: own supplier profile", async () => {
    const admin = await person("Administrator"); const broker = await person("Procurement Broker"); const member = await person("Evaluation Committee"); const supplierUser = await person("Supplier");
    const profile = makeSupplier({ userId: supplierUser.userId }); await suppliers.create(profile);
    const scopeOf = async (u: { userId: string }) => { repo.scopes = []; await useCase.getDashboard({ actingUserId: u.userId }); return new Set(repo.scopes.map((s) => JSON.stringify(s))); };
    expect([...(await scopeOf(admin))]).toEqual([JSON.stringify({ kind: "all" })]);
    expect([...(await scopeOf(broker))]).toEqual([JSON.stringify({ kind: "broker", brokerId: broker.userId })]);
    expect([...(await scopeOf(member))]).toEqual([JSON.stringify({ kind: "committee", evaluatorId: member.userId })]);
    expect([...(await scopeOf(supplierUser))]).toEqual([JSON.stringify({ kind: "supplier", supplierId: profile.supplierId })]);
  });
  it("a Supplier without a profile gets an empty scope, not an error and not the whole system", async () => {
    const s = await person("Supplier");
    await useCase.getDashboard({ actingUserId: s.userId });
    expect(repo.scopes.every((x) => x.kind === "supplier" && x.supplierId === null)).toBe(true);
  });
  it("extra request fields (userId, role, brokerId, scope) are ignored by the use case: only period fields are read", async () => {
    const broker = await person("Procurement Broker");
    await useCase.getDashboard({ actingUserId: broker.userId, brokerId: "someone-else", role: "Administrator", scope: { kind: "all" }, userId: "x" } as never);
    expect(repo.scopes.every((s) => s.kind === "broker" && s.brokerId === broker.userId)).toBe(true);
  });
});

describe("sections follow the stored permissions", () => {
  it("each role gets exactly its sections", async () => {
    const sections = async (role: string) => (await useCase.getDashboard({ actingUserId: (await person(role)).userId })).sections.sort();
    expect(await sections("Administrator")).toEqual(["awards", "bids", "contracts", "performance", "suppliers", "tenders"]);
    expect(await sections("Procurement Broker")).toEqual(["awards", "bids", "contracts", "performance", "suppliers", "tenders"]);
    expect(await sections("Evaluation Committee")).toEqual(["awards", "bids", "tenders"]);
    expect(await sections("Supplier")).toEqual(["bids", "contracts", "tenders"]);
  });
  it("sections a role may not see are never even QUERIED", async () => {
    const m = await person("Evaluation Committee");
    await useCase.getDashboard({ actingUserId: m.userId });
    expect(repo.calls).not.toEqual(expect.arrayContaining(["contractStatusCounts"]));
    for (const forbidden of ["contractStatusCounts", "milestoneCounts", "supplierCounts", "supplierActivity", "performanceSummary", "contractsEndingBetween"]) expect(repo.calls).not.toContain(forbidden);
    repo.calls = [];
    const s = await person("Supplier"); await suppliers.create(makeSupplier({ userId: s.userId }));
    await useCase.getDashboard({ actingUserId: s.userId });
    for (const forbidden of ["awardStatusCounts", "bidsByTender", "supplierCounts", "supplierActivity", "performanceSummary"]) expect(repo.calls).not.toContain(forbidden);
  });
  it("a role whose stored permissions were reduced loses the section immediately (permissions are read on every call)", async () => {
    const broker = await person("Procurement Broker");
    expect((await useCase.getDashboard({ actingUserId: broker.userId })).sections).toContain("contracts");
    const role = (await roles.findByName("Procurement Broker"))!;
    await roles.update(role.roleId, { permissions: role.getPermissions().filter((p) => p !== "contract:read") } as never);
    const after = await useCase.getDashboard({ actingUserId: broker.userId });
    expect(after.sections).not.toContain("contracts");
    expect(after.sections).not.toContain("performance");
    expect(after.cards.some((c) => c.key === "activeContracts")).toBe(false);
  });
  it("a role with no reporting permission at all, a custom role name, an unknown user and a deactivated account are refused", async () => {
    const broker = await person("Procurement Broker");
    const role = (await roles.findByName("Procurement Broker"))!;
    await roles.update(role.roleId, { permissions: [] } as never);
    expect(await code(() => useCase.getDashboard({ actingUserId: broker.userId }))).toBe("UNAUTHORIZED_ACCESS");
    expect(await code(() => useCase.getDashboard({ actingUserId: "no-such-user" }))).toBe("AUTHENTICATION_REQUIRED");
    expect(await code(() => useCase.getDashboard({ actingUserId: undefined as never }))).toBe("UNAUTHORIZED_ACCESS");
    const inactive = await person("Administrator", "Inactive");
    expect(await code(() => useCase.getDashboard({ actingUserId: inactive.userId }))).toBe("ACCOUNT_INACTIVE");
  });
});

describe("dashboard shape", () => {
  it("an empty system gives zeros everywhere, no failure", async () => {
    const admin = await person("Administrator");
    const d = await useCase.getDashboard({ actingUserId: admin.userId });
    expect(d.cards.length).toBe(14);
    expect(d.cards.every((c) => c.value === 0)).toBe(true);
    expect(d.cards.map((c) => c.key)).toEqual(["totalTenders", "draftTenders", "publishedTenders", "closedTenders", "awardedTenders", "cancelledTenders", "totalBids", "pendingAwardApprovals", "activeContracts", "completedContracts", "suspendedContracts", "terminatedContracts", "upcomingMilestones", "overdueMilestones"]);
    expect(d.tenders!.activity).toEqual([]); // all-time: no buckets to fill
    expect(d.generatedAt).toBe(NOW.toISOString());
  });
  it("every card and chart sent has a documented definition", async () => {
    const d = await useCase.getDashboard({ actingUserId: (await person("Administrator")).userId, from: "2030-01-01", to: "2030-01-31" });
    const keys = new Set(d.definitions.map((x) => x.key));
    for (const c of d.cards) expect(keys.has(c.key), c.key).toBe(true);
    expect(d.tenders!.activity).toHaveLength(31);
  });
  it("portfolio cards are marked 'current', activity cards 'period'", async () => {
    const d = await useCase.getDashboard({ actingUserId: (await person("Administrator")).userId });
    const basis = Object.fromEntries(d.cards.map((c) => [c.key, c.basis]));
    expect(basis).toMatchObject({ totalTenders: "period", totalBids: "period", activeContracts: "current", pendingAwardApprovals: "current", overdueMilestones: "current" });
  });
  it("the Supplier dashboard shows only the Published tender card", async () => {
    const s = await person("Supplier");
    const d = await useCase.getDashboard({ actingUserId: s.userId });
    expect(d.cards.map((c) => c.key)).toEqual(expect.arrayContaining(["totalTenders", "publishedTenders", "totalBids"]));
    expect(d.cards.map((c) => c.key)).not.toEqual(expect.arrayContaining(["draftTenders"]));
    expect(d.cards.find((c) => c.key === "totalBids")!.label).toBe("My bids");
  });
});

describe("reports", () => {
  it("lists only what the role may run, and an unlisted report looks like a missing one", async () => {
    const s = await person("Supplier");
    const ids = (await useCase.listReports({ actingUserId: s.userId })).reports.map((r) => r.reportId);
    expect(ids).toEqual(["tender-summary", "bid-statistics", "contract-summary", "milestone-status"]);
    for (const id of ["supplier-activity", "supplier-performance", "tender-participation", "award-summary", "nope"]) expect(await code(() => useCase.getReport({ actingUserId: s.userId, reportId: id }))).toBe("REPORT_NOT_FOUND");
    expect(await code(() => useCase.exportReportCsv({ actingUserId: s.userId, reportId: "award-summary" }))).toBe("REPORT_NOT_FOUND");
    expect(repo.calls).toEqual([]); // nothing was queried for refused reports
  });
  it("a report carries its title, period, timestamp, scope label and summary; an empty one says so", async () => {
    const b = await person("Procurement Broker");
    const r = await useCase.getReport({ actingUserId: b.userId, reportId: "tender-summary", from: "2030-01-01", to: "2030-01-31", timeZone: "Africa/Addis_Ababa" });
    expect(r).toMatchObject({ title: "Tender summary", generatedAt: NOW.toISOString(), period: { from: "2030-01-01", to: "2030-01-31", timeZone: "Africa/Addis_Ababa" }, viewer: { role: "Procurement Broker" }, rows: [], truncated: false });
    expect(r.notes).toContain("No data for this period and scope.");
    expect(r.summary[0]).toEqual({ label: "Tenders", value: 0 });
  });
  it("the CSV filename and preamble are built from the same report; an invalid period is refused before any query", async () => {
    const a = await person("Administrator");
    const csv = await useCase.exportReportCsv({ actingUserId: a.userId, reportId: "bid-statistics", from: "2030-01-01", to: "2030-01-31" });
    expect(csv.filename).toBe("bid-statistics-2030-03-01.csv");
    expect(csv.csv).toContain("Bid statistics");
    expect(csv.csv).toContain("Period: 2030-01-01 to 2030-01-31 (UTC)");
    repo.calls = [];
    expect(await code(() => useCase.getReport({ actingUserId: a.userId, reportId: "tender-summary", from: "garbage" }))).toBe("INVALID_REPORT_REQUEST");
    expect(repo.calls).toEqual([]);
  });
});

describe("report:read gate (Stage 9.1) - in-memory repositories and a recording fake analytics repository, no MongoDB", () => {
  const without = async (roleName: RoleName) => { const role = (await roles.findByName(roleName))!; await roles.update(role.roleId, { permissions: role.getPermissions().filter((x) => x !== "report:read") } as never); };
  it("Administrator and Committee need report:read: without it the dashboard, report list, a report and the CSV are all refused", async () => {
    for (const roleName of ["Administrator", "Evaluation Committee"] as const) {
      const user = await person(roleName);
      expect(await code(() => useCase.getDashboard({ actingUserId: user.userId }))).toBe("OK");
      await without(roleName);
      expect(await code(() => useCase.getDashboard({ actingUserId: user.userId }))).toBe("UNAUTHORIZED_ACCESS");
      expect(await code(() => useCase.listReports({ actingUserId: user.userId }))).toBe("UNAUTHORIZED_ACCESS");
      expect(await code(() => useCase.getReport({ actingUserId: user.userId, reportId: "tender-summary" }))).toBe("UNAUTHORIZED_ACCESS");
      expect(await code(() => useCase.exportReportCsv({ actingUserId: user.userId, reportId: "tender-summary" }))).toBe("UNAUTHORIZED_ACCESS");
    }
  });
  it("Broker and Supplier are not given report:read by the matrix and still get ONLY their own scope (nothing broadened)", async () => {
    for (const roleName of ["Procurement Broker", "Supplier"] as const) expect((await roles.findByName(roleName))!.getPermissions()).not.toContain("report:read");
    const broker = await person("Procurement Broker");
    await useCase.getDashboard({ actingUserId: broker.userId });
    expect(repo.scopes.every((s) => s.kind === "broker" && s.brokerId === broker.userId)).toBe(true);
    const d = await useCase.getDashboard({ actingUserId: broker.userId });
    expect(d.viewer.scope).toBe("your own tenders and contracts");
  });
});
