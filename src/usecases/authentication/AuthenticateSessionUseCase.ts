import { AuthenticationRequiredException, UserNotFoundException } from "@/entities/exceptions";
import type { TokenServiceInterface } from "@/interfaces/services/TokenServiceInterface";
import type { GetCurrentUserUseCase } from "./GetCurrentUserUseCase";
import type { AuthenticateSessionInput, RenewedSessionDto, UserResponseDto } from "./dtos";

/**
 * Turns a session token into the authenticated user (ODD AuthenticationUseCase: validating a
 * session). Not named in the ODD; added in Stage 1E so that controllers, which may only use
 * use cases, have one place that answers "who is calling?" for every protected operation.
 *
 * 1. A missing or empty token, or one the token service rejects (malformed, forged, expired,
 *    revoked), gives AuthenticationRequiredException. All of these look the same to the caller.
 * 2. Only the user id from the token is used. The role in the token is ignored: the account and
 *    its role are read again from storage by GetCurrentUserUseCase, which also rejects accounts
 *    that are no longer allowed to authenticate (AccountInactiveException).
 * 3. A token for an account that no longer exists is not a valid session either.
 *
 * 4. Stage 20 (sliding session): executeWithRenewal() does the same and, only AFTER every check above has passed, asks the token
 *    service for a renewed token of the same session. A rejected, expired, revoked or deactivated session is never renewed, and the
 *    renewal cannot move the absolute session limit (the token service caps it).
 *
 * If the token service cannot check revocation (for example the database is down) its error is
 * passed on: the request fails, it is never treated as authenticated. This use case never logs.
 */
export class AuthenticateSessionUseCase {
  constructor(
    private readonly tokens: TokenServiceInterface,
    private readonly currentUser: GetCurrentUserUseCase,
  ) {}

  async execute(input: AuthenticateSessionInput): Promise<UserResponseDto> {
    return (await this.executeWithRenewal(input)).user;
  }

  /** The authenticated user, plus a renewed session token when the session is due for renewal (otherwise null). */
  async executeWithRenewal(input: AuthenticateSessionInput): Promise<{ user: UserResponseDto; renewed: RenewedSessionDto | null }> {
    const token = input?.token;
    if (typeof token !== "string" || token === "") throw new AuthenticationRequiredException();

    const claims = await this.tokens.verify(token);
    if (claims === null) throw new AuthenticationRequiredException();

    let user: UserResponseDto;
    try {
      // The password-change cut-off compares the time of SIGN-IN (constant across renewals), not the time of the latest renewal.
      const signedInAt = claims.authenticatedAt ?? claims.issuedAt;
      user = await this.currentUser.execute({ userId: claims.userId, ...(signedInAt !== undefined ? { tokenIssuedAt: signedInAt } : {}) });
    } catch (error) {
      if (error instanceof UserNotFoundException) throw new AuthenticationRequiredException();
      throw error;
    }
    const renewed = this.tokens.renew ? await this.tokens.renew(claims) : null;
    return { user, renewed };
  }
}
