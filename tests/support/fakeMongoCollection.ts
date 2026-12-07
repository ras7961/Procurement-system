import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";

type Doc = Record<string, unknown> & { _id: unknown };

/**
 * A tiny in-memory stand-in for a MongoDB collection. It supports ONLY what MongoTenderRepository uses:
 * createIndex, dropIndex, insertOne, findOne, countDocuments, deleteMany, find().sort().skip().limit().toArray(), findOneAndUpdate with $set, deleteOne,
 * and the filters equality, $in, $gt, $lt and a top-level $or. It lets the repository's own code (mapping, conditional writes, error
 * translation) run without a server. It proves nothing about real MongoDB behaviour: the integration tests do that.
 */
export class FakeMongoCollection {
  readonly documents = new Map<unknown, Doc>();
  readonly indexes: Array<{ spec: Record<string, number>; name?: string; unique?: boolean; partialFilterExpression?: Record<string, unknown> }> = [];
  /** Runs once, just before the next findOneAndUpdate / deleteOne is evaluated: use it to change the data "between the read and the write". */
  beforeNextWrite: (() => void) | null = null;
  /** When set, every operation fails with this error (a stand-in for a driver failure). */
  failWith: Error | null = null;
  /** Fails only the next findOneAndUpdate / deleteOne / insertOne, then clears itself: a stand-in for a crash between two steps. */
  failNextWrite: Error | null = null;

  async createIndex(spec: Record<string, number>, options: { name?: string; unique?: boolean; partialFilterExpression?: Record<string, unknown> } = {}): Promise<string> {
    this.#maybeFail();
    this.indexes.push({ spec, name: options.name, unique: options.unique, partialFilterExpression: options.partialFilterExpression });
    return options.name ?? "index";
  }

  /** Like the driver: dropping an index that does not exist fails with IndexNotFound (code 27). */
  async dropIndex(name: string): Promise<void> {
    this.#maybeFail();
    const at = this.indexes.findIndex((i) => i.name === name);
    if (at < 0) throw Object.assign(new Error(`index not found with name [${name}]`), { code: 27, codeName: "IndexNotFound" });
    this.indexes.splice(at, 1);
  }

  async insertOne(document: Doc): Promise<{ insertedId: unknown }> {
    this.#maybeFail();
    this.#runBeforeWrite();
    if (this.documents.has(document._id)) {
      throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000, keyPattern: { _id: 1 } });
    }
    // Unique indexes behave like MongoDB's: a second document with the same key values is refused with E11000 and its keyPattern.
    for (const index of this.indexes.filter((candidate) => candidate.unique)) {
      const keys = Object.keys(index.spec);
      // A partial index covers only the documents matching its filter. Understood: `{ field: { $type: "string" } }` and `{ field: value }`.
      const covered = (doc: Doc) =>
        Object.entries(index.partialFilterExpression ?? {}).every(([field, c]) =>
          typeof c === "object" && c !== null ? (c as { $type?: string }).$type !== "string" || typeof doc[field] === "string" : doc[field] === c,
        );
      const clash = covered(document) && [...this.documents.values()].some((existing) => covered(existing) && keys.every((key) => existing[key] === document[key]));
      if (clash) throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000, keyPattern: index.spec });
    }
    this.documents.set(document._id, structuredClone(document));
    return { insertedId: document._id };
  }

  async findOne(filter: Record<string, unknown>): Promise<Doc | null> {
    this.#maybeFail();
    const found = [...this.documents.values()].find((doc) => matches(doc, filter));
    return found ? structuredClone(found) : null;
  }

  find(filter: Record<string, unknown>) {
    this.#maybeFail();
    let rows = [...this.documents.values()].filter((doc) => matches(doc, filter)).map((doc) => structuredClone(doc));
    const cursor = {
      sort: (spec: Record<string, 1 | -1>) => {
        rows = rows.sort((a, b) => {
          for (const [key, direction] of Object.entries(spec)) {
            const left = comparable(a[key]);
            const right = comparable(b[key]);
            if (left !== right) return (left < right ? -1 : 1) * direction;
          }
          return 0;
        });
        return cursor;
      },
      skip: (count: number) => {
        rows = rows.slice(count);
        return cursor;
      },
      limit: (count: number) => {
        rows = rows.slice(0, count);
        return cursor;
      },
      toArray: async () => rows,
    };
    return cursor;
  }

  async findOneAndUpdate(filter: Record<string, unknown>, update: { $set: Record<string, unknown> }, options: { returnDocument?: "before" | "after" } = {}): Promise<Doc | null> {
    this.#maybeFail();
    this.#runBeforeWrite();
    const found = [...this.documents.values()].find((doc) => matches(doc, filter));
    if (!found) return null;
    const next = { ...found, ...structuredClone(update.$set) };
    this.documents.set(found._id, next);
    return structuredClone(options.returnDocument === "before" ? found : next);
  }

  /** Test support for a fake transaction: a copy of the documents that restore() puts back (indexes are untouched). */
  snapshot(): Map<unknown, Doc> {
    return new Map([...this.documents].map(([id, doc]) => [id, structuredClone(doc)]));
  }
  restore(snapshot: Map<unknown, Doc>): void {
    this.documents.clear();
    for (const [id, doc] of snapshot) this.documents.set(id, structuredClone(doc));
  }

  async countDocuments(filter: Record<string, unknown> = {}): Promise<number> {
    this.#maybeFail();
    return [...this.documents.values()].filter((doc) => matches(doc, filter)).length;
  }

  async deleteMany(filter: Record<string, unknown>): Promise<{ deletedCount: number }> {
    this.#maybeFail();
    this.#runBeforeWrite();
    const found = [...this.documents.values()].filter((doc) => matches(doc, filter));
    for (const doc of found) this.documents.delete(doc._id);
    return { deletedCount: found.length };
  }

  async deleteOne(filter: Record<string, unknown>): Promise<{ deletedCount: number }> {
    this.#maybeFail();
    this.#runBeforeWrite();
    const found = [...this.documents.values()].find((doc) => matches(doc, filter));
    if (!found) return { deletedCount: 0 };
    this.documents.delete(found._id);
    return { deletedCount: 1 };
  }

  #runBeforeWrite(): void {
    if (this.failNextWrite) {
      const error = this.failNextWrite;
      this.failNextWrite = null;
      throw error;
    }
    const hook = this.beforeNextWrite;
    this.beforeNextWrite = null;
    hook?.();
  }

  #maybeFail(): void {
    if (this.failWith) throw this.failWith;
  }
}

function comparable(value: unknown): number | string {
  if (value instanceof Date) return value.getTime();
  return value as number | string;
}

function matches(doc: Doc, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === "$or") return (condition as Array<Record<string, unknown>>).some((branch) => matches(doc, branch));
    const value = doc[key];
    if (condition instanceof Date) return value instanceof Date && value.getTime() === condition.getTime();
    if (typeof condition === "object" && condition !== null) {
      const operators = condition as { $in?: unknown[]; $gt?: unknown; $lt?: unknown };
      if (operators.$in) return operators.$in.includes(value);
      if ((operators.$gt !== undefined || operators.$lt !== undefined) && (value === null || value === undefined)) return false; // like MongoDB: a range never matches null/missing
      if (operators.$gt !== undefined) return comparable(value) > comparable(operators.$gt);
      if (operators.$lt !== undefined) return comparable(value) < comparable(operators.$lt);
      throw new Error(`fake collection: unsupported filter on ${key}`);
    }
    return value === condition;
  });
}

/** A MongoDBConnection stand-in that hands the repository the fake collection. */
export function fakeConnection(collection: FakeMongoCollection): MongoDBConnection {
  return { getDatabase: async () => ({ collection: () => collection }) } as unknown as MongoDBConnection;
}


/**
 * A MongoDBConnection stand-in with SEVERAL named collections, for repositories that write more than one (Stage 6C).
 * `transactions: true` simulates a replica set: withTransaction() snapshots every collection and restores them if the work throws.
 * That checks the repository's all-or-nothing LOGIC only; it proves nothing about a real MongoDB transaction.
 */
export function fakeDatabaseConnection(collections: Record<string, FakeMongoCollection>, options: { transactions?: boolean } = {}): MongoDBConnection {
  const names = Object.keys(collections);
  const get = (name: string) => {
    const found = collections[name];
    if (!found) throw new Error(`fake database: no collection ${name} (have ${names.join(", ")})`);
    return found;
  };
  return {
    getDatabase: async () => ({ collection: (name: string) => get(name) }),
    supportsTransactions: async () => options.transactions === true,
    withTransaction: async <T>(work: (session: unknown) => Promise<T>): Promise<T> => {
      const saved = Object.fromEntries(names.map((n) => [n, get(n).snapshot()]));
      try {
        return await work({ fake: "session" });
      } catch (error) {
        for (const n of names) get(n).restore(saved[n]!);
        throw error;
      }
    },
  } as unknown as MongoDBConnection;
}
