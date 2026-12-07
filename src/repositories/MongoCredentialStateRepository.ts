import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { DEFAULT_CREDENTIAL_STATE, type CredentialState, type CredentialStateRepositoryInterface } from "@/interfaces/repositories/CredentialStateRepositoryInterface";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const CREDENTIAL_STATES_COLLECTION = "credential_states";
type Doc = { _id: string; mustChangePassword: boolean; sessionsValidFrom: Date | null };

/** MongoDB implementation of CredentialStateRepositoryInterface. `_id` is the userId. */
export class MongoCredentialStateRepository implements CredentialStateRepositoryInterface {
  readonly #db: CollectionRunner<Doc>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner<Doc>(connection, options.collectionName ?? CREDENTIAL_STATES_COLLECTION, []);
  }
  get(userId: string): Promise<CredentialState> {
    return this.#db.run(async (c) => {
      const d = await c.findOne({ _id: userId });
      return d ? { mustChangePassword: d.mustChangePassword === true, sessionsValidFrom: d.sessionsValidFrom instanceof Date ? new Date(d.sessionsValidFrom) : null } : { ...DEFAULT_CREDENTIAL_STATE };
    });
  }
  save(userId: string, state: CredentialState): Promise<void> {
    return this.#db.run(async (c) => {
      await c.replaceOne({ _id: userId }, { mustChangePassword: state.mustChangePassword, sessionsValidFrom: state.sessionsValidFrom }, { upsert: true });
    });
  }
}
