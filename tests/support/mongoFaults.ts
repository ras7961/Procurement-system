import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";

/** A fault is an Error to throw, or a function to run (it may kill the process) the next time findOneAndUpdate is called on that collection. */
export type Faults = Record<string, Error | (() => never) | undefined>;
/** The same connection, but the next findOneAndUpdate on a named collection throws once: a stand-in for "the process died between two steps". */
export function withFaults(connection: MongoDBConnection, faults: Faults): MongoDBConnection {
  const bind = (target: object, prop: string | symbol) => {
    const value = (target as Record<string | symbol, unknown>)[prop];
    return typeof value === "function" ? value.bind(target) : value;
  };
  return new Proxy(connection, {
    get(target, prop) {
      if (prop !== "getDatabase") return bind(target, prop);
      return async () => {
        const db = await target.getDatabase();
        return new Proxy(db, {
          get(d, p) {
            if (p !== "collection") return bind(d, p);
            return (name: string) =>
              new Proxy(d.collection(name), {
                get(c, m) {
                  if (m === "findOneAndUpdate" && faults[name]) {
                    return async () => {
                      const fault = faults[name]!;
                      faults[name] = undefined;
                      if (typeof fault === "function") fault();
                      throw fault;
                    };
                  }
                  return bind(c, m);
                },
              });
          },
        });
      };
    },
  });
}

