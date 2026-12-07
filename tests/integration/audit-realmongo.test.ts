import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { AuditEvent } from "@/entities/AuditEvent";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoAuditRepository } from "@/repositories/MongoAuditRepository";

/** REAL MongoDB audit repository tests. Skipped (never reported as passed) unless a MONGODB_TEST_* server is named. */
const URI = process.env.MONGODB_TEST_STANDALONE_URI?.trim() || process.env.MONGODB_TEST_REPLICA_URI?.trim() || null;
console.info(`[integration] Audit repository tests: ${URI ? "AVAILABLE" : "none (SKIPPED)"}`);

let connection: MongoDBConnection | null = null;
afterAll(async () => { if (connection) { await (await connection.getDatabase()).dropDatabase(); await connection.closeConnection(); } });

describe.skipIf(URI === null)("MongoAuditRepository on a real MongoDB", () => {
  const ev = (i: number, extra: Partial<Parameters<typeof AuditEvent.create>[0]> = {}) => AuditEvent.create({
    eventId: `e${i}`, actorUserId: i % 2 ? "ua" : "ub", actorName: "N", actorRole: "Administrator", action: i % 3 ? "tender.publish" : "award.approve",
    entityType: i % 3 ? "tender" : "award", entityId: `id${i}`, outcome: i % 5 ? "Success" : "Denied", occurredAt: new Date(Date.UTC(2026, 0, 1, 0, i)), details: { n: i }, ...extra,
  });
  const repo = () => {
    const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: URI!, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
    connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
    return new MongoAuditRepository(connection);
  };

  it("appends, filters, pages newest first, counts, and exposes no update or delete", async () => {
    const r = repo();
    for (let i = 0; i < 20; i += 1) await r.append(ev(i));
    const all = await r.search({ limit: 100, skip: 0 });
    expect(all.total).toBe(20);
    expect(all.items[0]?.toProps().eventId).toBe("e19");
    expect((await r.search({ limit: 5, skip: 5 })).items.map((e) => e.toProps().eventId)).toEqual(["e14", "e13", "e12", "e11", "e10"]);
    expect((await r.search({ limit: 100, skip: 0, outcome: "Denied" })).total).toBe(4);
    expect((await r.search({ limit: 100, skip: 0, action: "award.approve", actorUserId: "ua" })).items.every((e) => e.toProps().actorUserId === "ua")).toBe(true);
    expect((await r.search({ limit: 100, skip: 0, entityType: "tender", entityId: "id1" })).total).toBe(1);
    expect((await r.search({ limit: 100, skip: 0, from: new Date(Date.UTC(2026, 0, 1, 0, 10)), to: new Date(Date.UTC(2026, 0, 1, 0, 12)) })).total).toBe(3);
    expect(Object.getOwnPropertyNames(MongoAuditRepository.prototype).filter((n) => /update|delete|remove|drop/i.test(n))).toEqual([]);
  });
  it("refuses a duplicate event id (append-only, no overwrite)", async () => {
    const r = repo();
    await r.append(ev(1));
    await expect(r.append(ev(1, { action: "tender.cancel" }))).rejects.toBeTruthy();
    expect((await r.search({ limit: 10, skip: 0 })).total).toBe(1);
  });
});
