# Stage 20 — Dependency remediation and sliding session

Branch `stage-20-session-and-deps` (from `stage-19-system-audit`). Not pushed.

## 1. Dependency advisory

**Finding (Stage 19):** `npm audit --omit=dev` reported one critical advisory: `cross-spawn` 7.0.0–7.0.6, command injection on Windows when spawning batch files (GHSA-ghv9-86vm-4v8m). Dependency paths: `argon2 → cross-env@10.1.0 → cross-spawn@7.0.6` and `eslint@9.39.5 → cross-spawn@7.0.6`.

**Remediation:** `npm audit fix` (never `--force`). Only `package-lock.json` changed; `package.json` is unchanged. `cross-spawn` 7.0.6 → 7.1.2 (patch/minor, within the existing semver ranges). The same command also moved the `typescript-eslint` packages 8.72.2 → 8.74.0 (with their nested `minimatch` 10.2.6 → 11.0.10, `brace-expansion` 5.0.12 → 5.1.2 and `ignore` 7.0.14 → 7.0.17), which cleared the moderate `typescript-eslint`/`minimatch` advisories, and added one small package (`@isaacs/nonrecursive-glob-match`). Lint and type-check still pass. The lockfile diff was inspected before it was accepted.

**Result:** `npm audit --omit=dev`: 0 vulnerabilities.

**Remaining advisories (development tooling only, not shipped):** `npm audit` (all dependencies) still reports 3, all in the test runner: `tinypool` ≤ 2.1.1 (critical: prototype-pollution gadget to RCE through worker options, GHSA-5gmw-xhrv-c9v3 / GHSA-85c8-ppgw-ccpr), `vitest` 0.0.95–4.1.10 (critical, because it depends on the two below) and `@vitest/mocker` ≤ 4.1.11 (moderate: path traversal / arbitrary file read through redirect mocks, GHSA-82fw-gwwq-j7x9). The only fix npm offers is `vitest@5.1.2`, a **major** upgrade (breaking), so it was not applied. These affect the test runner on a developer or CI machine that runs untrusted test code or options; the application and its production dependencies are not affected. Recommended later: a dedicated vitest 5 migration.

## 2. Session policy

| Rule | Implementation |
|---|---|
| Idle timeout 1 hour | `JWT_ACCESS_TOKEN_TTL_SECONDS` default 3600 (max 3600). It is the token's `exp`. |
| Absolute maximum 8 hours | New `JWT_SESSION_MAX_LIFETIME_SECONDS` (default and maximum 28800, must be ≥ idle timeout). Token claim `auth_time` (sign-in time) never changes; `exp` is capped at `auth_time + 8 h`; `verify()` refuses any token past it. |
| Renew on activity | `JwtTokenService.renew()` issues a new token for the SAME session (`sid`, `auth_time` kept; new `jti`, `iat`, `exp`). Done after every successful authentication, at most once per 60 s per session. |
| Never extend the absolute limit | `renew()` caps `exp` at the absolute end and returns nothing when there is nothing to extend. |
| Server-side enforcement | Every protected request authenticates through `SessionAuthenticator`; expired, forged, revoked or too-old tokens give 401. Unchanged from before. |
| Logout / password change / deactivation | Logout revokes the **session id** (not just one token), so renewed tokens of that session die too; the revocation record lives to the session's absolute end. Password change/reset: `sessionsValidFrom` is compared with the **sign-in time** (`auth_time`), so renewals cannot carry an old session across. Deactivation: the account is re-read on every request (403) and a rejected request is never renewed. |
| Cookie settings | Unchanged: HttpOnly, SameSite=Lax, Path=/, Secure in production. `Max-Age` equals the new expiry. |
| Races | Renewal happens only after all checks passed. Concurrent requests may each get a renewed cookie; all share one session id and one absolute limit. A renewal racing a logout or password change produces a cookie that is refused. If the revocation store is down the request fails (fail closed). |

**Where the code lives (reusing existing patterns):** `src/services/JwtTokenService.ts` (token claims, `renew`), `src/interfaces/services/TokenServiceInterface.ts` (optional `renew`, new claim fields), `src/usecases/authentication/AuthenticateSessionUseCase.ts` (`executeWithRenewal`), `src/controllers/SessionAuthenticator.ts` (`takeRenewal`), `src/controllers/sessionRenewal.ts` (new `withSessionRenewal` wrapper, same proxy pattern as `withAudit`), `src/infrastructure/container.ts` (wraps every authenticated controller; health and public portal are not wrapped), `src/infrastructure/configuration/EnvironmentConfiguration.ts`. No route handler, role, permission or use case other than authentication changed.

**Frontend:** the existing sign-in prompts and `?next=` return path are kept. The login page now explains why a user landed there when sent from a protected page, and the generic 401 message reads "Your session has ended. Please sign in again."

**Tokens issued before this change** have no `sid`/`auth_time`; they are accepted until their own (15-minute) expiry and then can no longer be renewed into a long session.

## 3. Known limits

- A browser request that was already in flight when the user changes their password may still overwrite the new cookie with an old one; that old cookie is refused (the user is asked to sign in again). Secure, mildly untidy.
- Any authenticated API call counts as activity. There is no background polling in the UI, so an idle open tab does not keep a session alive.
- Idle time is measured to the renewal interval: an active session is re-signed at most every 60 s, so the effective idle window is between 59 and 60 minutes.
- The revocation list is still in MongoDB; each protected request still performs one lookup (as before).

## 4. Verification (run on 2026-12-02)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npm run lint` | exit 0 |
| `npm run build` | exit 0 |
| `npx vitest run` incl. real-MongoDB suites | 133 files, **2625 passed, 3 skipped, 0 failed** (was 2602) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` (all) | 3 remaining, dev-only (vitest/tinypool/@vitest/mocker), fix needs vitest 5 (major) |
| Live HTTP check, real server + real MongoDB, idle timeout set to 120 s, real clock | Login cookie Max-Age 119; active request at 65 s returned a renewed cookie (Max-Age 119) and it worked; at 127 s the original cookie and a never-used second login both gave 401 while the renewed cookie gave 200; after logout the renewed cookie gave 401. Not a browser test; the 8-hour limit and the 1-hour default are proved only by the controllable-clock tests. |
| Browser (Playwright) | Not run in this stage. |

Tests: `tests/unit/session-sliding.test.ts` (19: 1-hour idle expiry, renewal, renewal throttling, no renewal of expired/forged sessions, 8-hour absolute limit, capped renewal, logout invalidation, logout-vs-renewal race, password-change invalidation including an in-flight renewal, deactivation, 20 concurrent requests, fail-closed revocation store, 401 without a session, Supplier 403 and Administrator 200 preserved), plus new cases in `jwt-token-service.test.ts` (renewal keeps session id, cap at absolute limit, pre-Stage-20 tokens) and `jwt-configuration.test.ts` (new setting). Updated expectations: default idle 3600, new token claims, revocation by session id, 401 message. The security world (`inMemorySecurityWorld.ts`) now installs the renewal wrapper, so all Stage 11 security tests also run with renewal active. Sealed-bid and role rules are covered by the existing suites, which all still pass; no procurement code changed. These are in-memory tests unless stated.

Idle timeouts of 60 s or less never renew (the renewal interval is 60 s); this matters only for test settings, not the 1-hour default.
