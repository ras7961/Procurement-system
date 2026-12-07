# Stage 11: security hardening

Improvement-plan items 1 (password change/reset), 2 (sign-in lockout), 3 (security headers), 7 (administrator edits name/e-mail). No new roles; the Administrator-only permission is the existing `user:manage`.

## What was built
| Item | Behaviour | Where |
|---|---|---|
| 1a Change own password | `POST /api/auth/password` (session + Origin). Current password required; new one 8–128 chars and different; wrong current password counts toward the lockout; all other sessions end; a fresh session cookie is issued. Screen `/account/password`. | `ChangePasswordUseCase`, `AuthenticationController.changePassword` |
| 1b Administrator reset | `POST /api/users/{id}/password-reset` returns a random 16-character temporary password ONCE (no e-mail exists). The old password and the user's sessions stop working; the user can do nothing but change the password (`PASSWORD_CHANGE_REQUIRED`, 403) until they do. Not for yourself or another Administrator. | `ResetUserPasswordUseCase`, `RandomPasswordGenerator` |
| 2 Lockout | 5 wrong passwords per e-mail in 15 minutes lock sign-in for that e-mail for 15 minutes: 429 `TOO_MANY_LOGIN_ATTEMPTS` + `Retry-After`. Unknown e-mails behave identically. Success clears the count. Stored as a SHA-256 of the e-mail with a TTL index. | `LoginUseCase`, `MongoLoginAttemptRepository` |
| 3 Headers | CSP, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy, COOP/CORP; HSTS in production only. | `securityHeaders.ts`, `next.config.ts` |
| 7 Edit profile | `PATCH /api/users/{id}` with `fullName` and/or `email` only (strict). Duplicate e-mail: 409. Another Administrator cannot be edited; your own profile can. Edit form on `/users`. | `UserManagementUseCase.updateProfile` |

Design choices: the password-change flag and the session cut-off live in a separate `credential_states` collection (`CredentialStateRepositoryInterface`), so the approved `User` entity is unchanged. Actions are audited (`auth.change_password`, `user.update_profile`, `user.reset_password`) by the Stage 13 wrapper; passwords are never stored in audit details.

## Honest limits
- **Lockout is per e-mail**, so someone who knows an e-mail can keep that account locked (denial of service). Chosen over per-IP counting, which is unreliable behind proxies. An Administrator reset clears a lockout.
- **No per-IP rate limiting** and no CAPTCHA.
- **Session cut-off has one-second resolution** (JWT `iat`). A token issued in the same second as a password change is not ended.
- **CSP keeps `'unsafe-inline'` for scripts** (Next.js inline start-up scripts; a nonce would make every page dynamic). Everything else is same-origin only.
- **The temporary password is shown once on screen and travels in the response body** (marked no-store); the Administrator must pass it on securely.
- **Sign-in now depends on the database counter**: if it is unreachable, sign-in fails closed (503), as it already did for users.
- No e-mail-based self-service reset exists (no mail system).

## Tests
- `tests/unit/security-hardening.test.ts` (14, in-memory world, real routes/controllers/JWT): lockout, unlock, window, unknown e-mail, change password, stale sessions, reset flow with forced change, profile edit.
- `tests/unit/security-hardening-pure.test.ts` (7): headers, form helpers.
- `tests/integration/security-realmongo.test.ts` (5, REAL MongoDB): atomic concurrent counting, window, TTL index, hashed key, credential state.
- `tests/playwright/security.spec.ts` (2, browser): headers on real responses, edit + reset + forced change + lockout through the screens, no CSP violations in the console.
- `tests/unit/auth-api-container.test.ts` was updated (two more in-memory repository mocks).
