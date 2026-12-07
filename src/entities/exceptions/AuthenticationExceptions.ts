import { AppError, type AppErrorOptions } from "./AppError";

/**
 * ODD: AuthenticationController / User possible exception "InvalidCredentialsException".
 *
 * The one generic failure a login attempt can produce. Its message is identical for an
 * unknown email, a wrong password, and an account that is Pending, Inactive or Suspended,
 * so a caller cannot tell which of these happened.
 */
export class InvalidCredentialsException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("InvalidCredentialsException", "Invalid email or password.", "INVALID_CREDENTIALS", 401, options);
  }
}

/**
 * Not listed in the ODD (the ODD's UnauthorizedAccessException means "authenticated but not
 * permitted", HTTP 403). Raised when a protected operation is attempted without a valid session:
 * no token, or a token that is malformed, forged, expired or revoked, or one whose account no
 * longer exists. The message is identical in all of these cases, so a caller learns nothing about why.
 */
export class AuthenticationRequiredException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("AuthenticationRequiredException", "Authentication is required.", "AUTHENTICATION_REQUIRED", 401, options);
  }
}

/**
 * ODD: AuthenticationController possible exception "AuthenticationServiceException".
 * The authentication machinery itself failed (for example a token could not be signed).
 * The message is generic; technical detail stays in `cause`.
 */
export class AuthenticationServiceException extends AppError {
  constructor(options?: AppErrorOptions) {
    super(
      "AuthenticationServiceException",
      "Authentication could not be completed.",
      "AUTHENTICATION_SERVICE_ERROR",
      500,
      options,
    );
  }
}

/** Stage 11: too many failed sign-in attempts for an email. The same answer for known and unknown emails. */
export class TooManyLoginAttemptsException extends AppError {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number, options?: AppErrorOptions) {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    super("TooManyLoginAttemptsException", `Too many failed sign-in attempts. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`, "TOO_MANY_LOGIN_ATTEMPTS", 429, options);
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

/** Stage 11: the account has a temporary password (set by an administrator) and must choose a new one before doing anything else. */
export class PasswordChangeRequiredException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("PasswordChangeRequiredException", "You must change your temporary password before continuing.", "PASSWORD_CHANGE_REQUIRED", 403, options);
  }
}

/** Stage 11: the current password given when changing a password is wrong. */
export class IncorrectCurrentPasswordException extends AppError {
  constructor(options?: AppErrorOptions) {
    super("IncorrectCurrentPasswordException", "The current password is incorrect.", "CURRENT_PASSWORD_INCORRECT", 400, options);
  }
}

/** Stage 11: the new password is not acceptable (policy, or the same as the current one). */
export class InvalidNewPasswordException extends AppError {
  constructor(issues: string[], options?: AppErrorOptions) {
    super("InvalidNewPasswordException", `The new password is not acceptable: ${issues.join("; ")}.`, "INVALID_NEW_PASSWORD", 400, { ...options, details: { issues } });
  }
}
