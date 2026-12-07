/**
 * Stage 11: credential state kept APART from the User entity (so the approved User entity and its contract are unchanged).
 *  - mustChangePassword: set when an administrator resets a password; the account can do nothing but change its password until then.
 *  - sessionsValidFrom: sessions (tokens) issued before this moment are no longer valid. Set on password change and reset, so a stolen
 *    session does not survive a password change.
 * An account with no stored state has the defaults.
 */
export interface CredentialState {
  mustChangePassword: boolean;
  sessionsValidFrom: Date | null;
}
export const DEFAULT_CREDENTIAL_STATE: CredentialState = { mustChangePassword: false, sessionsValidFrom: null };

export interface CredentialStateRepositoryInterface {
  get(userId: string): Promise<CredentialState>;
  /** Creates or replaces the state of one account. */
  save(userId: string, state: CredentialState): Promise<void>;
}

/** The default for code that does not use credential state (nothing stored, nothing saved). */
export const noCredentialState: CredentialStateRepositoryInterface = { get: async () => ({ ...DEFAULT_CREDENTIAL_STATE }), save: async () => undefined };
