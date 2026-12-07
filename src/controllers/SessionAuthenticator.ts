import { PasswordChangeRequiredException } from "@/entities/exceptions";
import type { AuthenticateSessionUseCase } from "@/usecases/authentication/AuthenticateSessionUseCase";
import type { RenewedSessionDto, UserResponseDto } from "@/usecases/authentication/dtos";
import { readSessionToken, type SessionCookieSettings } from "./sessionCookie";

/**
 * The reusable authentication helper for protected endpoints.
 *
 * A controller that needs the caller's identity does this and nothing more:
 *
 *     const user = await this.sessions.authenticate(request);
 *
 * It reads the session cookie, then AuthenticateSessionUseCase checks the token (signature,
 * issuer, audience, expiry, revocation) and loads the CURRENT account from the database. It throws
 *   - AuthenticationRequiredException (401) for a missing, invalid, expired or revoked token,
 *   - AccountInactiveException (403) when the account is no longer Active.
 * Both are AppErrors, which errorResponse() turns into the standard error body.
 *
 * What it does NOT do: decide what the user may do. Role-based authorization comes in a later
 * stage and stays in the use cases, which check the permission of the user returned here.
 * Only the HTTP part (reading the cookie) lives here; all rules live in the use case.
 */
export class SessionAuthenticator {
  /** Stage 20: renewed tokens waiting to be attached to the response of the request that earned them (see withSessionRenewal). */
  readonly #renewals = new WeakMap<Request, RenewedSessionDto>();

  constructor(
    private readonly authenticateSession: AuthenticateSessionUseCase,
    private readonly cookie: SessionCookieSettings,
  ) {}

  /** The session token from the request, if any. Exposed so logout can revoke it. */
  readToken(request: Request): string | undefined {
    return readSessionToken(request, this.cookie.name);
  }

  /** Stage 20: the renewed token this request earned, if any; it is handed over once. */
  takeRenewal(request: Request): RenewedSessionDto | null {
    const renewed = this.#renewals.get(request) ?? null;
    this.#renewals.delete(request);
    return renewed;
  }

  /**
   * Stage 11: an account with an administrator-set temporary password is refused everywhere (PasswordChangeRequiredException, 403)
   * unless the caller says it may continue: only "who am I" and "change my password" do.
   */
  async authenticate(request: Request, options: { allowPasswordChangeRequired?: boolean } = {}): Promise<UserResponseDto> {
    const { user, renewed } = await this.authenticateSession.executeWithRenewal({ token: this.readToken(request) });
    if (renewed !== null && !this.#renewals.has(request)) this.#renewals.set(request, renewed);
    if (user.mustChangePassword && options.allowPasswordChangeRequired !== true) throw new PasswordChangeRequiredException();
    return user;
  }
}

