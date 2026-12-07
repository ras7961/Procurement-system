import { jwtVerify, SignJWT } from "jose";
import { AuthenticationServiceException, InvalidConfigurationException } from "@/entities/exceptions";
import type { JwtSettings } from "@/infrastructure/configuration/EnvironmentConfiguration";
import type { RevokedTokenRepositoryInterface } from "@/interfaces/repositories/RevokedTokenRepositoryInterface";
import type { AuthTokenClaims, IssuedToken, TokenServiceInterface } from "@/interfaces/services/TokenServiceInterface";
import { generateId } from "@/shared/utilities/uuid";

/** The only signing algorithm accepted, for signing and for verifying. */
export const JWT_ALGORITHM = "HS256";
const MAX_TOKEN_LENGTH = 4096;
/** How far in the future an `iat` may be before the token is distrusted (clock differences between servers). */
const CLOCK_TOLERANCE_SECONDS = 30;
const SECRET_MIN_LENGTH = 32;
/** Stage 20: the default absolute session lifetime (8 hours) when the settings do not give one. */
export const DEFAULT_SESSION_MAX_LIFETIME_SECONDS = 8 * 60 * 60;
/** Stage 20: an active session is renewed at most this often, so a burst of requests does not re-sign a token each time. */
export const SESSION_RENEW_INTERVAL_SECONDS = 60;

export interface JwtTokenServiceOptions {
  /** Clock, replaceable in tests. */
  now?: () => Date;
  /** Called once if the settings use a temporary, per-process secret (development/test only). */
  onEphemeralSecret?: () => void;
}

interface ParsedToken {
  tokenId: string;
  /** Stage 20: the session this token belongs to. Renewed tokens keep it; logout revokes it, so every token of the session dies together. */
  sessionId: string;
  /** Stage 20: when the user really signed in (seconds). Never changes across renewals; the absolute lifetime counts from here. */
  authenticatedAt: number;
  expiresAtSeconds: number;
  userId: string;
  roleId: string;
  expiresAt: Date;
  issuedAt: number;
}

/**
 * services.JwtTokenService, implementing TokenServiceInterface (ODD: AuthenticationService).
 *
 * Tokens are JWTs signed with HS256 by the `jose` library. The payload holds only:
 *   sub (user id), jti (unique token id), iat, exp, iss, aud, and roleId (an opaque id).
 * No email, name, password or hash. Roles are re-read from storage when authorization needs them.
 *
 * verify() checks, in this order: format and length, algorithm allow-list (HS256 only), signature,
 * header type, issuer, audience, required claims, expiry, and then the revocation store. If the
 * revocation store cannot be reached the error is thrown (fail closed); the token is never accepted.
 *
 * Stage 20, sliding session: `exp` is the IDLE expiry (accessTokenTtlSeconds, 1 hour by default). Each token also carries
 * `sid` (the session id, constant for the whole session) and `auth_time` (when the user signed in, constant). A session can never
 * outlive auth_time + sessionMaxLifetimeSeconds (8 hours): issue() and renew() cap `exp` there and verify() refuses a token past it,
 * so renewal can never extend the absolute limit. renew() returns a fresh token for the same session; it never revives anything,
 * because it is only called with claims that verify() has just accepted (signature, expiry, absolute limit, revocation).
 * Revocation is by session id, so logging out ends the session even for a token that a concurrent request has just renewed.
 *
 * revoke() first verifies the token's signature and expiry, so only genuine, unexpired tokens ever
 * create a revocation record (nobody can fill the collection with made-up ids). It stores the
 * `jti` and the expiry, never the token.
 *
 * The settings are read lazily on first use, so building the application never fails because of
 * token configuration. Neither the secret nor a token is ever logged or put in an error.
 */
export class JwtTokenService implements TokenServiceInterface {
  readonly #settingsProvider: () => JwtSettings;
  readonly #revokedTokens: RevokedTokenRepositoryInterface;
  readonly #now: () => Date;
  readonly #onEphemeralSecret: () => void;
  #ready: { settings: JwtSettings; key: Uint8Array } | null = null;

  constructor(
    settingsProvider: () => JwtSettings,
    revokedTokens: RevokedTokenRepositoryInterface,
    options: JwtTokenServiceOptions = {},
  ) {
    this.#settingsProvider = settingsProvider;
    this.#revokedTokens = revokedTokens;
    this.#now = options.now ?? (() => new Date());
    this.#onEphemeralSecret = options.onEphemeralSecret ?? (() => undefined);
  }

  async issue(claims: AuthTokenClaims): Promise<IssuedToken> {
    if (!isNonEmptyString(claims?.userId) || !isNonEmptyString(claims?.roleId)) {
      throw new AuthenticationServiceException({ details: { reason: "token claims are incomplete" } });
    }
    const { settings, key } = this.#load();
    const issuedAt = Math.floor(this.#now().getTime() / 1000);
    return this.#sign(claims.userId, claims.roleId, generateId(), issuedAt, issuedAt, settings, key);
  }

  /**
   * Stage 20: a fresh token for the same session, or null when no renewal is due (renewed less than
   * SESSION_RENEW_INTERVAL_SECONDS ago, or the absolute limit leaves nothing to extend). Takes claims that verify() returned.
   */
  async renew(claims: AuthTokenClaims): Promise<IssuedToken | null> {
    if (!isNonEmptyString(claims?.sessionId) || typeof claims.authenticatedAt !== "number" || typeof claims.issuedAt !== "number" || typeof claims.expiresAt !== "number") return null;
    const { settings, key } = this.#load();
    const now = Math.floor(this.#now().getTime() / 1000);
    if (now - claims.issuedAt < SESSION_RENEW_INTERVAL_SECONDS) return null;
    if (now >= claims.authenticatedAt + maxLifetime(settings)) return null;
    const renewed = await this.#sign(claims.userId, claims.roleId, claims.sessionId, claims.authenticatedAt, now, settings, key);
    // Near the absolute limit the new expiry would not be later than the old one: keep the old token.
    return renewed.expiresAt.getTime() / 1000 > claims.expiresAt ? renewed : null;
  }

  async #sign(userId: string, roleId: string, sessionId: string, authenticatedAt: number, issuedAt: number, settings: JwtSettings, key: Uint8Array): Promise<IssuedToken> {
    const expiresAt = Math.min(issuedAt + settings.accessTokenTtlSeconds, authenticatedAt + maxLifetime(settings));
    try {
      const token = await new SignJWT({ roleId, sid: sessionId, auth_time: authenticatedAt })
        .setProtectedHeader({ alg: JWT_ALGORITHM, typ: "JWT" })
        .setSubject(userId)
        .setJti(generateId())
        .setIssuedAt(issuedAt)
        .setExpirationTime(expiresAt)
        .setIssuer(settings.issuer)
        .setAudience(settings.audience)
        .sign(key);
      return { token, expiresAt: new Date(expiresAt * 1000) };
    } catch (error) {
      throw new AuthenticationServiceException({ cause: error });
    }
  }

  async verify(token: string): Promise<AuthTokenClaims | null> {
    const parsed = await this.#parse(token);
    if (parsed === null) return null;
    // A failure here propagates on purpose: "could not check" must never mean "not revoked".
    if (await this.#revokedTokens.isRevoked(parsed.sessionId)) return null;
    return { userId: parsed.userId, roleId: parsed.roleId, issuedAt: parsed.issuedAt, sessionId: parsed.sessionId, authenticatedAt: parsed.authenticatedAt, expiresAt: parsed.expiresAtSeconds };
  }

  async revoke(token: string): Promise<void> {
    const parsed = await this.#parse(token);
    // Invalid, unknown or already expired tokens need no record: they are rejected anyway.
    if (parsed === null) return;
    // The record lives until the session's ABSOLUTE end, because renewed tokens of this session could otherwise outlast it.
    const { settings } = this.#load();
    await this.#revokedTokens.revoke(parsed.sessionId, new Date((parsed.authenticatedAt + maxLifetime(settings)) * 1000));
  }

  /** Cryptographic and claim checks only. Returns null for anything that is not a valid, current token. */
  async #parse(token: unknown): Promise<ParsedToken | null> {
    if (!isNonEmptyString(token) || token.length > MAX_TOKEN_LENGTH) return null;
    const { settings, key } = this.#load();
    const now = this.#now();
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: [JWT_ALGORITHM],
        typ: "JWT",
        issuer: settings.issuer,
        audience: settings.audience,
        requiredClaims: ["sub", "jti", "iat", "exp", "iss", "aud"],
        currentDate: now,
      });
      const { sub, jti, iat, exp, roleId, sid, auth_time: authTime } = payload;
      if (!isNonEmptyString(sub) || !isNonEmptyString(jti) || !isNonEmptyString(roleId)) return null;
      if (typeof iat !== "number" || typeof exp !== "number") return null;
      if (iat > now.getTime() / 1000 + CLOCK_TOLERANCE_SECONDS) return null;
      // Tokens issued before Stage 20 have neither claim: their own id and issue time stand in (they expire within their old TTL).
      const sessionId = isNonEmptyString(sid) ? sid : jti;
      const authenticatedAt = typeof authTime === "number" ? authTime : iat;
      if (authenticatedAt > iat || authenticatedAt > now.getTime() / 1000 + CLOCK_TOLERANCE_SECONDS) return null;
      // The absolute lifetime: whatever the token's own `exp`, a session older than the limit is over.
      if (now.getTime() / 1000 >= authenticatedAt + maxLifetime(settings)) return null;
      return { tokenId: jti, sessionId, authenticatedAt, userId: sub, roleId, expiresAt: new Date(exp * 1000), expiresAtSeconds: exp, issuedAt: iat };
    } catch {
      // Malformed, wrong signature, wrong algorithm, wrong issuer/audience, expired, missing claims, ...
      return null;
    }
  }

  #load(): { settings: JwtSettings; key: Uint8Array } {
    if (this.#ready) return this.#ready;
    const settings = this.#settingsProvider();
    if (typeof settings.secret !== "string" || settings.secret.length < SECRET_MIN_LENGTH) {
      throw new InvalidConfigurationException([`JWT_SECRET: must be at least ${SECRET_MIN_LENGTH} characters`]);
    }
    if (settings.secretSource === "ephemeral") this.#onEphemeralSecret();
    this.#ready = { settings, key: new TextEncoder().encode(settings.secret) };
    return this.#ready;
  }
}

function maxLifetime(settings: JwtSettings): number {
  return settings.sessionMaxLifetimeSeconds ?? DEFAULT_SESSION_MAX_LIFETIME_SECONDS;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}
