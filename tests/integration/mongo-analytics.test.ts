import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { AnalyticsController } from "@/controllers/AnalyticsController";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoAnalyticsRepository } from "@/repositories/MongoAnalyticsRepository";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { ProcurementAnalyticsUseCase, type DashboardDto } from "@/usecases/reporting/ProcurementAnalyticsUseCase";
import { ANALYTICS_NOW, seedAnalytics, type AnalyticsSeed } from "../support/analyticsSeed";

/**
 * REAL MongoDB tests for Stage 9 (aggregation correctness and scope). Run only against servers named by
 *   MONGODB_TEST_REPLICA_URI (replica set)   MONGODB_TEST_STANDALONE_URI (standalone)
 * and SKIPPED otherwise (never reported as passed). Each target gets a throw-away database seeded by tests/support/analyticsSeed.ts
 * (real repositories, no fakes). The reporting queries are read-only single aggregations, so the SAME tests run on both topologies.
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Analytics tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });

async function world(uri: string) {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  const seed = await seedAnalytics(connection);
  const analytics = new ProcurementAnalyticsUseCase(new AuthorizeUseCase(seed.repos.users, seed.repos.roles), new MongoAnalyticsRepository(connection), seed.repos.suppliers, () => ANALYTICS_NOW);
  const card = (d: DashboardDto, key: string) => d.cards.find((c) => c.key === key)?.value;
  const dash = (user: { userId: string }, period: { from?: string; to?: string; timeZone?: string } = {}) => analytics.getDashboard({ actingUserId: user.userId, ...period });
  const code = async (run: () => Promise<unknown>) => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };
  return { seed, analytics, connection, card, dash, code };
}
const labels = (rows: { label: string; count: number }[] | undefined) => Object.fromEntries((rows ?? []).map((r) => [r.label, r.count]));

for (const target of TARGETS) {
  const uri = target.uri;
  describe.skipIf(uri === null)(`REAL MongoDB (${target.name}): Stage 9 dashboard, reports and exports`, () => {
    let w: Awaited<ReturnType<typeof world>>;
    const ready = async () => (w ??= await world(uri!));

    it("ADMINISTRATOR sees everything, each record counted once (current award per tender, unsealed bids only)", async () => {
      const { seed, card, dash } = await ready();
      const d = await dash(seed.people.admin);
      expect(d.viewer.scope).toMatch(/all procurement/);
      expect(d.sections).toEqual(expect.arrayContaining(["tenders", "bids", "awards", "contracts", "suppliers", "performance"]));
      expect([card(d, "totalTenders"), card(d, "draftTenders"), card(d, "publishedTenders"), card(d, "closedTenders"), card(d, "awardedTenders"), card(d, "cancelledTenders")]).toEqual([7, 2, 1, 2, 1, 1]);
      // bids: closedA (2 incl. 1 withdrawn) + awardedA (1) + closedB (1) = 4. The two bids on the open tender are SEALED and not counted.
      expect(card(d, "totalBids")).toBe(4);
      expect(d.bids!.sealedTenders).toBe(1);
      expect(labels(d.bids!.status)).toEqual({ Submitted: 2, "Under Evaluation": 0, Accepted: 1, Rejected: 0, Withdrawn: 1 });
      expect(d.notes.join(" ")).toMatch(/sealed/);
      // awards: closedA has two awards (a returned one and a newer pending one) but is ONE tender with ONE current award
      expect(labels(d.awards!.status)).toEqual({ PendingApproval: 1, Approved: 1, Rejected: 1, ReturnedForReevaluation: 0 });
      expect(card(d, "pendingAwardApprovals")).toBe(1);
      expect([card(d, "activeContracts"), card(d, "completedContracts"), card(d, "suspendedContracts"), card(d, "terminatedContracts")]).toEqual([1, 1, 1, 0]);
      expect(labels(d.contracts!.status)).toEqual({ Draft: 1, Active: 1, Completed: 1, Suspended: 1, Terminated: 0 });
      expect([card(d, "overdueMilestones"), card(d, "upcomingMilestones")]).toEqual([3, 1]);
      expect(labels(d.milestones!.status)).toEqual({ Pending: 5, "In Progress": 0, Completed: 1, Rejected: 0 });
      expect(d.contracts!.endingSoon.map((c) => c.contractTitle)).toEqual(["Contract A1"]); // active and ending within 60 days
      expect(d.suppliers!.registered).toBe(3);
      expect(labels(d.suppliers!.verification)).toEqual({ Pending: 1, Verified: 1, Rejected: 1 });
      expect(d.performance).toEqual([{ companyName: "Alpha Supplies PLC", completedEvaluations: 1, averageOverallScore: 80 }]);
      // participation by tender covers unsealed tenders only, most bids first
      expect(d.bids!.byTender!.map((r) => [r.title, r.received, r.withdrawn])).toEqual([["Closed A", 2, 1], ["Awarded A", 1, 0], ["Closed B", 1, 0]]);
      expect(d.definitions.map((x) => x.key)).toEqual(expect.arrayContaining(["totalTenders", "totalBids", "overdueMilestones"]));
    });

    it("a BROKER sees only their own tenders, bids, awards, contracts and milestones", async () => {
      const { seed, card, dash } = await ready();
      const a = await dash(seed.people.brokerA);
      expect([card(a, "totalTenders"), card(a, "totalBids"), card(a, "pendingAwardApprovals"), card(a, "activeContracts"), card(a, "suspendedContracts"), card(a, "overdueMilestones"), card(a, "upcomingMilestones")]).toEqual([4, 3, 1, 1, 0, 2, 1]);
      expect(a.bids!.sealedTenders).toBe(1);
      expect(a.performance!.length).toBe(1);
      const b = await dash(seed.people.brokerB);
      expect([card(b, "totalTenders"), card(b, "totalBids"), card(b, "pendingAwardApprovals"), card(b, "activeContracts"), card(b, "suspendedContracts"), card(b, "overdueMilestones"), card(b, "upcomingMilestones")]).toEqual([3, 1, 0, 0, 1, 1, 0]);
      expect(b.performance).toEqual([]); // broker B has no contract with a completed evaluation
      expect(labels(b.awards!.status).Rejected).toBe(1);
      expect(b.contracts!.endingSoon).toEqual([]); // B1 is Suspended, not Active
    });

    it("an EVALUATION COMMITTEE member sees only their counted tenders: no contracts, no suppliers, no withdrawn bids", async () => {
      const { seed, card, dash } = await ready();
      const c1 = await dash(seed.people.c1);
      expect(c1.sections.sort()).toEqual(["awards", "bids", "tenders"]);
      expect([card(c1, "totalTenders"), card(c1, "closedTenders"), card(c1, "totalBids"), card(c1, "pendingAwardApprovals")]).toEqual([1, 1, 1, 1]);
      expect(labels(c1.bids!.status)).not.toHaveProperty("Withdrawn");
      expect(c1.cards.some((c) => c.key === "activeContracts")).toBe(false);
      expect(c1.suppliers).toBeUndefined();
      expect(c1.performance).toBeUndefined();
      // a member who declared a conflict, and one with no assignment, get a valid, EMPTY dashboard
      for (const person of [seed.people.c2, seed.people.c3]) {
        const d = await dash(person);
        expect([card(d, "totalTenders"), card(d, "totalBids"), card(d, "pendingAwardApprovals")]).toEqual([0, 0, 0]);
        expect(d.bids!.byTender).toEqual([]);
      }
    });

    it("a SUPPLIER sees only their own bids and contracts and Published tenders: no awards, no competitors, no Draft contracts", async () => {
      const { seed, card, dash } = await ready();
      const s1 = await dash(seed.people.s1User);
      expect(s1.sections.sort()).toEqual(["bids", "contracts", "tenders"]);
      expect([card(s1, "totalTenders"), card(s1, "totalBids")]).toEqual([1, 3]); // 1 Published tender visible; own bids incl. the one on the still-open tender
      expect(s1.cards.map((c) => c.key)).not.toContain("draftTenders");
      expect(s1.bids!.byTender).toBeUndefined(); // other suppliers' participation is competitor information
      expect(s1.bids!.sealedTenders).toBe(0);
      expect([card(s1, "activeContracts"), card(s1, "completedContracts")]).toEqual([1, 1]);
      expect(labels(s1.contracts!.status)).not.toHaveProperty("Draft");
      expect(card(s1, "overdueMilestones")).toBe(1); // M2 only: the Draft contract's milestone M6 is hidden
      expect(s1.awards).toBeUndefined();
      expect(s1.suppliers).toBeUndefined();
      expect(s1.performance).toBeUndefined(); // performance evaluations are not available to Suppliers
      const s2 = await dash(seed.people.s2User);
      expect([card(s2, "totalBids"), card(s2, "suspendedContracts"), card(s2, "overdueMilestones"), card(s2, "activeContracts")]).toEqual([3, 1, 1, 0]);
      expect(labels(s2.bids!.status).Withdrawn).toBe(1); // a supplier sees its own withdrawn bid
      const s3 = await dash(seed.people.s3User);
      expect([card(s3, "totalBids"), card(s3, "activeContracts")]).toEqual([0, 0]);
    });

    it("DATE RANGES: calendar days in the chosen zone, inclusive end, half-open instants", async () => {
      const { seed, card, dash } = await ready();
      // tender Edge B was created 2030-01-31T21:30Z = 2030-02-01 00:30 in Addis Ababa
      const addis = await dash(seed.people.admin, { from: "2030-01-01", to: "2030-01-31", timeZone: "Africa/Addis_Ababa" });
      const utc = await dash(seed.people.admin, { from: "2030-01-01", to: "2030-01-31", timeZone: "UTC" });
      expect(card(addis, "totalTenders")).toBe(4); // draftA, openA, closedA, closedB: Edge B is already February in Addis
      expect(card(utc, "totalTenders")).toBe(5); // ... but still January in UTC
      const feb = await dash(seed.people.admin, { from: "2030-02-01", to: "2030-02-28", timeZone: "Africa/Addis_Ababa" });
      expect(card(feb, "totalTenders")).toBe(3); // Edge B, cancelledB (Feb 1 08:00Z), awardedA
      // bids are filtered by their own submission date; sealed ones stay out whatever the period
      expect(card(await dash(seed.people.admin, { from: "2030-01-01", to: "2030-01-22" }), "totalBids")).toBe(1);
      // the time series covers the whole period with zeros for quiet days
      expect(addis.period).toMatchObject({ from: "2030-01-01", to: "2030-01-31", timeZone: "Africa/Addis_Ababa", granularity: "day" });
      expect(addis.tenders!.activity).toHaveLength(31);
      expect(addis.tenders!.activity.find((p) => p.bucket === "2030-01-05")?.count).toBe(1);
      expect(addis.tenders!.activity.reduce((n, p) => n + p.count, 0)).toBe(4);
      // portfolio cards (contracts, awards, milestones) are current-state and ignore the period
      expect(card(addis, "activeContracts")).toBe(1);
      expect(card(addis, "pendingAwardApprovals")).toBe(1);
      // an empty period is valid and all-zero
      const none = await dash(seed.people.admin, { from: "2031-01-01", to: "2031-01-31" });
      expect([card(none, "totalTenders"), card(none, "totalBids")]).toEqual([0, 0]);
      expect(none.tenders!.activity.every((p) => p.count === 0)).toBe(true);
      // weekly and monthly buckets
      const quarter = await dash(seed.people.admin, { from: "2030-01-01", to: "2030-03-31" });
      expect(quarter.period.granularity).toBe("week");
      expect(quarter.tenders!.activity.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.bucket))).toBe(true);
      expect(quarter.tenders!.activity.reduce((n, p) => n + p.count, 0)).toBe(card(quarter, "totalTenders"));
      const year = await dash(seed.people.admin, { from: "2029-01-01", to: "2030-12-31" });
      expect(year.period.granularity).toBe("month");
      expect(year.tenders!.activity.find((p) => p.bucket === "2030-01")?.count).toBe(5);
    });

    it("rejects bad periods and time zones", async () => {
      const { seed, dash, code } = await ready();
      for (const bad of [{ from: "2030-13-01" }, { from: "2030-02-30" }, { from: "nonsense" }, { from: "2030-03-01", to: "2030-01-01" }, { from: "2000-01-01", to: "2030-01-01" }, { timeZone: "Mars/Olympus" }, { timeZone: "../etc" }]) {
        expect(await code(() => dash(seed.people.admin, bad)), JSON.stringify(bad)).toBe("INVALID_REPORT_REQUEST");
      }
    });

    it("REPORTS: what each role may run, and the same scope as the dashboard", async () => {
      const { seed, analytics, code } = await ready();
      const ids = async (u: { userId: string }) => (await analytics.listReports({ actingUserId: u.userId })).reports.map((r) => r.reportId).sort();
      expect(await ids(seed.people.admin)).toEqual(["award-summary", "bid-statistics", "contract-delivery", "contract-summary", "milestone-status", "supplier-activity", "supplier-performance", "tender-competition", "tender-participation", "tender-summary", "tender-timelines"]);
      expect(await ids(seed.people.brokerA)).toEqual(await ids(seed.people.admin));
      expect(await ids(seed.people.c1)).toEqual(["award-summary", "bid-statistics", "tender-competition", "tender-participation", "tender-summary", "tender-timelines"]);
      expect(await ids(seed.people.s1User)).toEqual(["bid-statistics", "contract-summary", "milestone-status", "tender-summary"]);
      // a report the role may not run answers exactly like one that does not exist
      for (const [who, id] of [[seed.people.s1User, "supplier-activity"], [seed.people.s1User, "tender-participation"], [seed.people.s1User, "award-summary"], [seed.people.c1, "contract-summary"], [seed.people.c1, "supplier-performance"], [seed.people.admin, "no-such-report"]] as const) {
        expect(await code(() => analytics.getReport({ actingUserId: who.userId, reportId: id })), id).toBe("REPORT_NOT_FOUND");
      }
      const tenderSummary = await analytics.getReport({ actingUserId: seed.people.brokerB.userId, reportId: "tender-summary" });
      expect(tenderSummary.rows.map((r) => r.title).sort()).toEqual(["Cancelled B", "Closed B", "Edge B"]);
      expect(tenderSummary.columns.map((c) => c.key)).not.toContain("brokerId");
      const participation = await analytics.getReport({ actingUserId: seed.people.c1.userId, reportId: "tender-participation" });
      expect(participation.rows).toEqual([{ title: "Closed A", status: "Closed", received: 1, withdrawn: 0 }]);
      const supplierContracts = await analytics.getReport({ actingUserId: seed.people.s1User.userId, reportId: "contract-summary" });
      expect(supplierContracts.rows.map((r) => r.title).sort()).toEqual(["Contract A1", "Contract A2"]); // no Draft contract A3
      const milestones = await analytics.getReport({ actingUserId: seed.people.admin.userId, reportId: "milestone-status" });
      expect(milestones.rows.map((r) => [r.milestone, r.overdue])).toEqual([["M1", false], ["M2", true], ["M6", true], ["M5", true], ["M3", false], ["M4", false]]);
      const bidStats = await analytics.getReport({ actingUserId: seed.people.admin.userId, reportId: "bid-statistics" });
      expect(bidStats.rows.filter((r) => r.measure === "Status").reduce((n, r) => n + (r.count as number), 0)).toBe(4);
      const awards = await analytics.getReport({ actingUserId: seed.people.admin.userId, reportId: "award-summary" });
      expect(awards.rows.map((r) => [r.tender, r.status]).sort()).toEqual([["Awarded A", "Approved"], ["Closed A", "PendingApproval"], ["Closed B", "Rejected"]]);
      const activity = await analytics.getReport({ actingUserId: seed.people.admin.userId, reportId: "supplier-activity" });
      expect(activity.rows.map((r) => [r.company, r.bids, r.contracts])).toEqual([["Alpha Supplies PLC", 2, 3], ["Beta Works PLC", 2, 1], ["=Gamma Trading", 0, 0]]);
      expect(JSON.stringify([tenderSummary, participation, supplierContracts, milestones, bidStats, awards, activity])).not.toMatch(/financialProposal|technicalProposal|brokerId|supplierId|userId|passwordHash|evaluatorId|declaration|hasConflict/);
    });

    it("CSV EXPORT: same data as the report, escaped, formula-safe, authorized, with a header even when empty", async () => {
      const { seed, analytics } = await ready();
      const csv = (await analytics.exportReportCsv({ actingUserId: seed.people.admin.userId, reportId: "supplier-activity" })).csv;
      expect(csv.startsWith("﻿")).toBe(true);
      expect(csv).toContain("'=Gamma Trading"); // the formula-looking company name is neutralised
      expect(csv).not.toMatch(/(^|,)=Gamma/m);
      expect(csv).toContain("Supplier,Verification,Registered,Bids,Contracts");
      expect(csv.split("\r\n").filter((l) => l.includes("Alpha Supplies"))).toHaveLength(1);
      const none = (await analytics.exportReportCsv({ actingUserId: seed.people.admin.userId, reportId: "tender-summary", from: "2031-01-01", to: "2031-01-31" })).csv;
      expect(none).toContain("Title,Category,Status,Created,Published,Submission deadline,Estimated budget");
      expect(none.trim().split("\r\n")).toHaveLength(4); // title, period, generated, header and no data rows
      const scoped = (await analytics.exportReportCsv({ actingUserId: seed.people.brokerA.userId, reportId: "tender-summary" })).csv;
      expect(scoped).toContain("Closed A");
      expect(scoped).not.toContain("Closed B"); // another broker's tender never reaches this broker's export
      const forbidden = analytics.exportReportCsv({ actingUserId: seed.people.s1User.userId, reportId: "supplier-activity" });
      await expect(forbidden).rejects.toMatchObject({ code: "REPORT_NOT_FOUND" });
    });

    it("the CONTROLLER validates input, authenticates, sends CSV headers, and never lets a request name another user or scope", async () => {
      const { seed, analytics } = await ready();
      const guard = (userId: string | null) => ({ requireAuthenticated: async () => { if (userId === null) throw Object.assign(new Error("x"), {}); return { userId }; } });
      const controller = (userId: string) => new AnalyticsController(analytics, guard(userId) as never, { allowedOrigin: () => "http://localhost:3000" });
      const as = controller(seed.people.brokerA.userId);
      const get = (path: string) => new Request(`http://localhost:3000${path}`);
      expect((await as.dashboard(get("/api/dashboard?from=2030-01-01&to=2030-01-31"))).status).toBe(200);
      for (const bad of ["?userId=abc", "?role=Administrator", "?brokerId=x", "?from=2030-01-01&from=2030-01-02", "?from=bad", "?timeZone=Nowhere/Land"]) {
        const res = await as.dashboard(get(`/api/dashboard${bad}`));
        expect(res.status, bad).toBe(400);
      }
      expect((await as.report(get("/api/reports/supplier-activity"), "supplier-activity")).status).toBe(200);
      expect((await as.report(get("/api/reports/%20bad"), "../etc")).status).toBe(404);
      const exp = await as.exportReport(get("/api/reports/tender-summary/export?from=2030-01-01&to=2030-12-31"), "tender-summary");
      expect(exp.status).toBe(200);
      expect(exp.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
      expect(exp.headers.get("Content-Disposition")).toMatch(/^attachment; filename="tender-summary-2030-03-01\.csv"$/);
      expect(exp.headers.get("Cache-Control")).toContain("no-store");
      const body = await exp.text();
      expect(body).toContain("Open A");
      expect(body).not.toContain("Closed B");
      const denied = await controller(seed.people.s1User.userId).exportReport(get("/api/reports/award-summary/export"), "award-summary");
      expect(denied.status).toBe(404);
    });

    it("REPORTS ARE READ-ONLY: running everything changes no stored record", async () => {
      const { seed, analytics, connection } = await ready();
      const db = await connection.getDatabase();
      const names = ["tenders", "bids", "awards", "contracts", "contractMilestones", "suppliers", "supplierPerformance", "committeeAssignments"];
      const snapshot = async () => JSON.stringify(await Promise.all(names.map(async (n) => (await db.collection(n).find({}).sort({ _id: 1 }).toArray()))));
      const before = await snapshot();
      for (const person of Object.values(seed.people)) {
        await analytics.getDashboard({ actingUserId: person.userId }).catch(() => undefined);
        for (const r of (await analytics.listReports({ actingUserId: person.userId }).catch(() => ({ reports: [] }))).reports) await analytics.exportReportCsv({ actingUserId: person.userId, reportId: r.reportId });
      }
      expect(await snapshot()).toBe(before);
    });

    it("CONCURRENT WRITES: dashboards and reports stay valid while records are being created", async () => {
      const { seed, analytics, card, connection } = await ready();
      const before = card(await analytics.getDashboard({ actingUserId: seed.people.admin.userId }), "totalTenders")!;
      const db = await connection.getDatabase();
      const base = (await db.collection("tenders").findOne({ title: "Draft A" }))!;
      const inserts = Array.from({ length: 20 }, (_, i) => db.collection("tenders").insertOne({ ...base, _id: `concurrent-${i}` as never, tenderId: `concurrent-${i}`, createdAt: ANALYTICS_NOW }));
      const reads = Array.from({ length: 20 }, () => analytics.getDashboard({ actingUserId: seed.people.admin.userId }).then((d) => card(d, "totalTenders")!));
      const reports = Array.from({ length: 5 }, () => analytics.exportReportCsv({ actingUserId: seed.people.admin.userId, reportId: "tender-summary" }).then((r) => r.csv));
      const [, totals, csvs] = await Promise.all([Promise.all(inserts), Promise.all(reads), Promise.all(reports)]);
      for (const t of totals) { expect(t).toBeGreaterThanOrEqual(before); expect(t).toBeLessThanOrEqual(before + 20); }
      for (const csv of csvs) expect(csv.startsWith("\uFEFF")).toBe(true);
      expect(card(await analytics.getDashboard({ actingUserId: seed.people.admin.userId }), "totalTenders")).toBe(before + 20);
      await db.collection("tenders").deleteMany({ _id: { $regex: /^concurrent-/ } as never }); // leave the shared dataset as it was
    });

    it("QUERY PLANS: scoped aggregations do not scan whole collections where an existing index applies", async () => {
      const { seed, connection } = await ready();
      const db = await connection.getDatabase();
      // a broker's tenders: uses the existing (brokerId, createdAt) index
      const tenderPlan = JSON.stringify(await db.collection("tenders").find({ brokerId: seed.people.brokerA.userId }).explain("queryPlanner"));
      expect(tenderPlan).toContain("IXSCAN");
      // a supplier's own bids: existing (supplierId, submissionDate) index
      const bidPlan = JSON.stringify(await db.collection("bids").find({ supplierId: seed.suppliers.S1.supplierId, submissionDate: { $gte: new Date(0) } }).explain("queryPlanner"));
      expect(bidPlan).toContain("IXSCAN");
      // the joins look tenders/contracts up by _id (always indexed)
      const joinPlan = JSON.stringify(await db.collection("tenders").find({ _id: seed.tenders.closedA.tenderId as never }).explain("queryPlanner"));
      expect(joinPlan).toMatch(/IDHACK|IXSCAN/);
    });
  });
}

void ({} as AnalyticsSeed);
