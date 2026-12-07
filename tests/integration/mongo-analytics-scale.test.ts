import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoAnalyticsRepository } from "@/repositories/MongoAnalyticsRepository";
import { generateId } from "@/shared/utilities/uuid";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { ProcurementAnalyticsUseCase } from "@/usecases/reporting/ProcurementAnalyticsUseCase";
import { ANALYTICS_NOW, seedAnalytics } from "../support/analyticsSeed";

/**
 * REAL MongoDB performance check (Stage 9). The small realistic seed is multiplied to thousands of records by cloning REAL stored documents
 * (so the shapes and indexes are the real ones), then the dashboard and every report are timed per role. The bounds are deliberately generous
 * (they catch a collection-scan-per-record regression, not a few milliseconds). Runs on the replica set only; skipped when it is not configured.
 */
const uri = process.env.MONGODB_TEST_REPLICA_URI?.trim() || null;
const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });

describe.skipIf(uri === null)("REAL MongoDB (replica set): Stage 9 query performance on thousands of records", () => {
  it("dashboard and reports stay fast, scoped and index-backed at scale", async () => {
    const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri!, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
    const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
    open.push(connection);
    const seed = await seedAnalytics(connection);
    const db = await connection.getDatabase();
    const sample = async (name: string, filter: object = {}) => (await db.collection(name).findOne(filter))!;
    const baseTender = await sample("tenders", { status: "Closed", brokerId: seed.people.brokerA.userId });
    const baseBid = await sample("bids", { tenderId: baseTender._id as never });
    const baseContract = await sample("contracts", { status: "Active" });
    const baseMilestone = await sample("contractMilestones", { status: "Pending" });
    const brokers = Array.from({ length: 10 }, (_, i) => (i === 0 ? seed.people.brokerA.userId : `scale-broker-${i}`));
    const tenders: Record<string, unknown>[] = []; const bids: Record<string, unknown>[] = []; const contracts: Record<string, unknown>[] = []; const milestones: Record<string, unknown>[] = [];
    const DAY = 86_400_000;
    for (let i = 0; i < 3000; i += 1) {
      const id = generateId();
      const created = new Date(ANALYTICS_NOW.getTime() - (i % 700) * DAY);
      tenders.push({ ...baseTender, _id: id, tenderId: id, brokerId: brokers[i % 10], createdAt: created, status: i % 7 === 0 ? "Published" : "Closed" });
      for (let b = 0; b < 4; b += 1) bids.push({ ...baseBid, _id: generateId(), bidId: undefined, tenderId: id, supplierId: `scale-supplier-${b}`, submissionDate: new Date(created.getTime() + DAY), status: b === 3 ? "Withdrawn" : "Submitted" });
      if (i % 2 === 0) {
        const cid = generateId();
        contracts.push({ ...baseContract, _id: cid, contractId: cid, tenderId: id, awardId: generateId(), contractReference: `CT-SCALE-${i}`, brokerId: brokers[i % 10], supplierId: `scale-supplier-${i % 4}`, createdAt: created });
        for (let m = 0; m < 4; m += 1) { const mid = generateId(); milestones.push({ ...baseMilestone, _id: mid, milestoneId: mid, contractId: cid, dueDate: new Date(ANALYTICS_NOW.getTime() + (m - 2) * 20 * DAY) }); }
      }
    }
    for (const b of bids) if (b.bidId === undefined) b.bidId = b._id;
    await db.collection("tenders").insertMany(tenders as never[]);
    await db.collection("bids").insertMany(bids as never[]);
    await db.collection("contracts").insertMany(contracts as never[]);
    await db.collection("contractMilestones").insertMany(milestones as never[]);

    const analytics = new ProcurementAnalyticsUseCase(new AuthorizeUseCase(seed.repos.users, seed.repos.roles), new MongoAnalyticsRepository(connection), seed.repos.suppliers, () => ANALYTICS_NOW);
    const timings: Record<string, number> = {};
    const time = async (label: string, run: () => Promise<unknown>) => { const t = performance.now(); await run(); timings[label] = Math.round(performance.now() - t); };
    await time("warm-up", () => analytics.getDashboard({ actingUserId: seed.people.admin.userId }));
    await time("dashboard admin (all time)", () => analytics.getDashboard({ actingUserId: seed.people.admin.userId }));
    await time("dashboard admin (90 days)", () => analytics.getDashboard({ actingUserId: seed.people.admin.userId, from: "2030-01-01", to: "2030-03-01", timeZone: "Africa/Addis_Ababa" }));
    await time("dashboard broker", () => analytics.getDashboard({ actingUserId: seed.people.brokerA.userId }));
    await time("dashboard supplier", () => analytics.getDashboard({ actingUserId: seed.people.s1User.userId }));
    await time("dashboard committee", () => analytics.getDashboard({ actingUserId: seed.people.c1.userId }));
    for (const report of (await analytics.listReports({ actingUserId: seed.people.admin.userId })).reports) await time(`report ${report.reportId}`, () => analytics.getReport({ actingUserId: seed.people.admin.userId, reportId: report.reportId }));
    console.info("[performance] Stage 9 on", tenders.length, "tenders,", bids.length, "bids,", contracts.length, "contracts,", milestones.length, "milestones (ms):", JSON.stringify(timings));
    for (const [label, ms] of Object.entries(timings)) expect(ms, label).toBeLessThan(5000);

    // the scoped first stage of a broker's pipelines is index-backed (no collection scan of tenders)
    const plan = JSON.stringify(await db.collection("tenders").aggregate([{ $match: { brokerId: brokers[0], status: { $in: ["Closed", "Awarded"] } } }]).explain("queryPlanner"));
    expect(plan).toContain("IXSCAN");
    expect(plan).not.toContain("COLLSCAN");
    // the join into bids uses the (tenderId, ...) index: examining a tender's bids does not scan the bids collection
    const joinPlan = JSON.stringify(await db.collection("bids").find({ tenderId: baseTender._id as never }).explain("executionStats"));
    expect(joinPlan).toContain("IXSCAN");
    expect(joinPlan).toMatch(/"totalDocsExamined":\s*[0-9]\b/);

    // scoped results stay correct at scale: a broker's total equals the sum of their own tenders only
    const mine = tenders.filter((t) => t.brokerId === brokers[0]).length + 4; // + brokerA's 4 seeded tenders
    expect((await analytics.getDashboard({ actingUserId: seed.people.brokerA.userId })).cards.find((c) => c.key === "totalTenders")!.value).toBe(mine);
  }, 120_000);
});
