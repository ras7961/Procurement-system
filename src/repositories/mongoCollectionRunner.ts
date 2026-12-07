import type { Collection, Document } from "mongodb";
import { AppError, ContractModifiedException, DatabaseOperationException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { describeDriverError } from "./mongoErrors";

/** Helpers shared by the contract-administration Mongo repositories (not a repository itself). */
export type IndexSpec = { key: Record<string, 1 | -1>; name: string; unique?: boolean; partialFilterExpression?: Record<string, unknown>; /** TTL index: documents expire at the date in the key field (0 seconds after it). */ expireAfterSeconds?: number };

/** Shared plumbing for these repositories: connection, idempotent indexes on first use, and driver-error translation. */
export interface CollectionRunner<T extends Document> {
  run<R>(operation: (c: Collection<T>) => Promise<R>): Promise<R>;
}

export function createCollectionRunner<T extends Document>(connection: MongoDBConnection, name: string, specs: IndexSpec[], translate: (error: unknown) => AppError | null = () => null): CollectionRunner<T> {
  let indexes: Promise<void> | null = null;
  return {
    async run<R>(operation: (c: Collection<T>) => Promise<R>): Promise<R> {
      try {
        const collection = (await connection.getDatabase()).collection<T>(name);
        indexes ??= (async () => {
          for (const s of specs) await collection.createIndex(s.key, { name: s.name, ...(s.unique ? { unique: true } : {}), ...(s.expireAfterSeconds !== undefined ? { expireAfterSeconds: s.expireAfterSeconds } : {}), ...(s.partialFilterExpression ? { partialFilterExpression: s.partialFilterExpression } : {}) });
        })().catch((error: unknown) => {
          indexes = null;
          throw error;
        });
        await indexes;
        return await operation(collection);
      } catch (error) {
        if (error instanceof AppError) throw error;
        const translated = translate(error);
        if (translated !== null) throw translated;
        throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
      }
    },
  };
}

/** Conditional update by `_id` and `version`: no match means missing (not found) or changed meanwhile (modified). */
export async function conditionalUpdate<T extends Document>(c: Collection<T>, id: string, expectedVersion: number, changes: Record<string, unknown>, notFound: () => AppError): Promise<Record<string, unknown>> {
  const updated = await c.findOneAndUpdate({ _id: id, version: expectedVersion } as never, { $set: changes } as never, { returnDocument: "after" });
  if (updated) return updated as unknown as Record<string, unknown>;
  if (!(await c.findOne({ _id: id } as never))) throw notFound();
  throw new ContractModifiedException();
}

