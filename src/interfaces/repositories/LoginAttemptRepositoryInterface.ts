/**
 * Stage 11: failed sign-in attempts, counted per EMAIL (known or not, so the behaviour is the same for both and reveals nothing).
 * The identifier is the email as typed; implementations must store only a one-way hash of it, never the address.
 * `recordFailure` must be atomic: simultaneous wrong guesses cannot slip past the limit.
 */
export interface LoginAttemptPolicy {
  /** Failures within `windowMs` that cause a lockout. */
  maxFailures: number;
  windowMs: number;
  lockMs: number;
}
export interface LoginAttemptRepositoryInterface {
  /** The moment the lockout ends, or null when the identifier is not locked. */
  getLockedUntil(identifier: string, now: Date): Promise<Date | null>;
  /** Counts one failure and returns the end of the lockout if this failure (or an earlier one) locked it, else null. */
  recordFailure(identifier: string, now: Date, policy: LoginAttemptPolicy): Promise<Date | null>;
  /** Forgets the failures (after a successful sign-in or an administrator password reset). */
  reset(identifier: string): Promise<void>;
}
