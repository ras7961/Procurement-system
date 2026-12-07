import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { LoginAttemptPolicy, LoginAttemptRepositoryInterface } from "@/interfaces/repositories/LoginAttemptRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const LOGIN_ATTEMPTS_COLLECTION = "login_attempts";
type Doc = { _id: string; failures: number; windowStart: Date; lockedUntil: Date | null; expireAt: Date };

/** Only a SHA-256 hash of the (trimmed, lower-case) email is stored, never the address. */
async function keyOf(identifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(identifier.trim().toLowerCase()));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * MongoDB implementation. recordFailure is ONE atomic upsert with an aggregation-pipeline update (MongoDB 4.2+), so concurrent wrong
 * guesses are all counted. Documents expire by themselves (TTL index on expireAt).
 */
export class MongoLoginAttemptRepository implements LoginAttemptRepositoryInterface {
  readonly #db: CollectionRunner<Doc>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<Doc>(connection, options.collectionName ?? LOGIN_ATTEMPTS_COLLECTION, [{ key: { expireAt: 1 }, name: "expireAt_ttl", expireAfterSeconds: 0 }]);
  }

  getLockedUntil(identifier: string, now: Date): Promise<Date | null> {
    return this.#db.run(async (c) => {
      const d = await c.findOne({ _id: await keyOf(identifier) });
      return d?.lockedUntil instanceof Date && d.lockedUntil > now ? new Date(d.lockedUntil) : null;
    });
  }

  recordFailure(identifier: string, now: Date, policy: LoginAttemptPolicy): Promise<Date | null> {
    const cutoff = new Date(now.getTime() - policy.windowMs);
    const lockUntil = new Date(now.getTime() + policy.lockMs);
    const expireAt = new Date(now.getTime() + Math.max(policy.windowMs, policy.lockMs));
    return this.#db.run(async (c) => {
      const id = await keyOf(identifier);
      const stale = { $or: [{ $eq: [{ $type: "$windowStart" }, "missing"] }, { $lte: ["$windowStart", cutoff] }] };
      const updated = await c.findOneAndUpdate(
        { _id: id },
        [
          { $set: { windowStart: { $cond: [stale, now, "$windowStart"] }, failures: { $cond: [stale, 1, { $add: [{ $ifNull: ["$failures", 0] }, 1] }] } } },
          { $set: { lockedUntil: { $cond: [{ $gte: ["$failures", policy.maxFailures] }, lockUntil, { $ifNull: ["$lockedUntil", null] }] }, expireAt } },
        ],
        { upsert: true, returnDocument: "after" },
      );
      return updated?.lockedUntil instanceof Date && updated.lockedUntil > now ? new Date(updated.lockedUntil) : null;
    });
  }

  reset(identifier: string): Promise<void> {
    return this.#db.run(async (c) => { await c.deleteOne({ _id: await keyOf(identifier) }); });
  }
}
