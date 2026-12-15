import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { AssistantInteraction } from "@/entities/AssistantHistory";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { ASSISTANT_HISTORY_COLLECTION, ASSISTANT_HISTORY_TTL_INDEX, MongoAssistantHistoryRepository } from "@/repositories/MongoAssistantHistoryRepository";

const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Assistant history tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}

const now = new Date("2026-01-15T10:00:00.000Z");
const turn = (id: string, userId: string, role: string, at = now) => AssistantInteraction.create({ interactionId: id, userId, role, question: "What next?", answer: "Open the tender.", sourcesUsed: ["GUIDE.pages"], nextStepsCount: 1, now: at });

for (const target of TARGETS) {
  const uri = target.uri;
  describe.skipIf(uri === null)(`REAL MongoDB (${target.name}): Stage 27 assistant history`, () => {
    it("creates the 90-day TTL index and the owner index", async () => {
      const connection = connect(uri!);
      const repo = new MongoAssistantHistoryRepository(connection);
      await repo.record(turn("t1", "u1", "Supplier"));
      const indexes = await (await connection.getDatabase()).collection(ASSISTANT_HISTORY_COLLECTION).indexes();
      const ttl = indexes.find((i) => i.name === ASSISTANT_HISTORY_TTL_INDEX);
      expect(ttl).toMatchObject({ key: { expiresAt: 1 }, expireAfterSeconds: 0 });
      expect(indexes.some((i) => i.name === "assistant_history_user_recent")).toBe(true);
    });

    it("scopes read, clear and feedback to one user, and counts roles without identities", async () => {
      const repo = new MongoAssistantHistoryRepository(connect(uri!));
      await repo.record(turn("a", "u1", "Supplier"));
      await repo.record(turn("b", "u2", "Supplier", new Date(now.getTime() + 1000)));
      await repo.record(turn("c", "u3", "Procurement Broker", new Date(now.getTime() + 2000)));
      expect((await repo.listForUser("u1", 20)).map((i) => i.interactionId)).toEqual(["a"]);
      expect(await repo.setFeedback("u2", "a", "helpful", null, now)).toBeNull();
      expect((await repo.setFeedback("u1", "a", "helpful", "Useful", now))!.feedback).toMatchObject({ rating: "helpful", comment: "Useful" });
      expect(await repo.clearForUser("u1")).toBe(1);
      expect(await repo.listForUser("u1", 20)).toEqual([]);
      const summary = await repo.summary(new Date(now.getTime() - 60_000));
      expect(summary.byRole).toEqual([{ role: "Supplier", total: 1, helpful: 0, notHelpful: 0 }, { role: "Procurement Broker", total: 1, helpful: 0, notHelpful: 0 }]);
      expect(JSON.stringify(summary)).not.toMatch(/u[1-3]|What next|Open the tender/);
    });
  });
}
