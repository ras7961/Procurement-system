import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import {
  AccountInactiveException,
  InvalidCredentialsException,
  RoleNotFoundException,
  TooManyLoginAttemptsException,
} from "@/entities/exceptions";
import type { LoginAttemptPolicy, LoginAttemptRepositoryInterface } from "@/interfaces/repositories/LoginAttemptRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { PasswordServiceInterface } from "@/interfaces/services/PasswordServiceInterface";
import type { TokenServiceInterface } from "@/interfaces/services/TokenServiceInterface";
import { toUserResponse, type LoginInput, type LoginResultDto } from "./dtos";
import { DUMMY_PASSWORD_HASH } from "./dummyPasswordHash";
import { PASSWORD_MAX_LENGTH } from "./passwordPolicy";

/** Stage 11: 5 wrong passwords for one email within 15 minutes lock sign-in for that email for 15 minutes. */
export const LOGIN_ATTEMPT_POLICY: LoginAttemptPolicy = { maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };
/** Used when no attempt store is wired (nothing is limited). */
export const noLoginAttempts: LoginAttemptRepositoryInterface = { getLockedUntil: async () => null, recordFailure: async () => null, reset: async () => undefined };

/**
 * Login (ODD AuthenticationUseCase: login; ODD User.authenticate()).
 *
 * Every way of failing to log in, namely a malformed request, an unknown email, a wrong
 * password, and a Pending, Inactive or Suspended account, throws the same
 * InvalidCredentialsException. The password is always checked exactly once, against a dummy
 * Argon2id hash when the email is unknown, so timing does not reveal which emails exist. The
 * account status is checked only after the password was verified, so it does not leak either.
 *
 * Stage 11 lockout: attempts are counted per email (known or unknown alike). While an email is locked, even the correct password is refused with
 * TooManyLoginAttemptsException (429) and no password is checked. The answer is the same for emails that do not exist, so it reveals nothing.
 * A successful sign-in clears the count. The trade-off (an attacker can keep a victim's sign-in locked by guessing) is documented in
 * docs/STAGE11_SECURITY_HARDENING.md.
 *
 * This use case never logs. It must not: it handles passwords and tokens.
 */
export class LoginUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly passwords: PasswordServiceInterface,
    private readonly tokens: TokenServiceInterface,
    private readonly attempts: LoginAttemptRepositoryInterface = noLoginAttempts,
    private readonly now: () => Date = () => new Date(),
    /** Stage 16: told AFTER a successful sign-in so the owner gets a notification. Never throws, never changes the result. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {}

  async execute(input: LoginInput): Promise<LoginResultDto> {
    const email = input?.email;
    const password = input?.password;
    if (
      typeof email !== "string" ||
      email.trim() === "" ||
      typeof password !== "string" ||
      password === "" ||
      password.length > PASSWORD_MAX_LENGTH
    ) {
      throw new InvalidCredentialsException();
    }

    const lockedUntil = await this.attempts.getLockedUntil(email, this.now());
    if (lockedUntil !== null) throw new TooManyLoginAttemptsException((lockedUntil.getTime() - this.now().getTime()) / 1000);

    const user = await this.users.findByEmail(email);
    const passwordMatches = await this.passwords.verify(password, user ? user.passwordHash : DUMMY_PASSWORD_HASH);
    if (user === null || !passwordMatches) {
      const lockedNow = await this.attempts.recordFailure(email, this.now(), LOGIN_ATTEMPT_POLICY);
      // The failure that triggers the lockout is still reported as a plain wrong-credentials answer; the next attempt gets the 429.
      void lockedNow;
      throw new InvalidCredentialsException();
    }

    try {
      user.assertCanAuthenticate();
    } catch (error) {
      // The real reason (the status) is deliberately not passed on.
      if (error instanceof AccountInactiveException) throw new InvalidCredentialsException();
      throw error;
    }

    const role = await this.roles.findById(user.roleId);
    if (role === null) throw new RoleNotFoundException();

    await this.attempts.reset(email);
    const issued = await this.tokens.issue({ userId: user.userId, roleId: role.roleId });
    const at = this.now();
    // One daily briefing per account per day (the date is the idempotency discriminator); no per-sign-in notification is sent.
    await this.events.record({ type: "account.daily_summary", entityType: "user", entityId: user.userId, discriminator: at.toISOString().slice(0, 10), actorUserId: user.userId, occurredAt: at });
    return { user: toUserResponse(user, role), token: issued.token, expiresAt: issued.expiresAt.toISOString() };
  }
}
