import { DEFAULT_CREDENTIAL_STATE, type CredentialState, type CredentialStateRepositoryInterface } from "@/interfaces/repositories/CredentialStateRepositoryInterface";

export class InMemoryCredentialStateRepository implements CredentialStateRepositoryInterface {
  readonly rows = new Map<string, CredentialState>();
  async get(userId: string) { const s = this.rows.get(userId); return s ? { ...s } : { ...DEFAULT_CREDENTIAL_STATE }; }
  async save(userId: string, state: CredentialState) { this.rows.set(userId, { ...state }); }
}
