import { AuthenticationController } from "@/controllers/AuthenticationController";
import { AuthorizationGuard } from "@/controllers/AuthorizationGuard";
import { SessionAuthenticator } from "@/controllers/SessionAuthenticator";
import { SESSION_COOKIE_NAME } from "@/controllers/sessionCookie";
import { withSessionRenewal } from "@/controllers/sessionRenewal";
import { UserManagementController } from "@/controllers/UserManagementController";
import { User } from "@/entities/User";
import type { JwtSettings } from "@/infrastructure/configuration/EnvironmentConfiguration";
import type { Container } from "@/infrastructure/container";
import { JwtTokenService } from "@/services/JwtTokenService";
import { generateId } from "@/shared/utilities/uuid";
import { AuthenticateSessionUseCase } from "@/usecases/authentication/AuthenticateSessionUseCase";
import { ChangePasswordUseCase } from "@/usecases/authentication/ChangePasswordUseCase";
import { CreateUserAccountUseCase } from "@/usecases/authentication/CreateUserAccountUseCase";
import { GetCurrentUserUseCase } from "@/usecases/authentication/GetCurrentUserUseCase";
import { LoginUseCase } from "@/usecases/authentication/LoginUseCase";
import { LogoutUseCase } from "@/usecases/authentication/LogoutUseCase";
import { RegisterSupplierUseCase } from "@/usecases/authentication/RegisterSupplierUseCase";
import { ResetUserPasswordUseCase } from "@/usecases/authentication/ResetUserPasswordUseCase";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { UserManagementUseCase } from "@/usecases/user/UserManagementUseCase";
import { installContainer, uninstallContainer } from "./authApiTestKit";
import { FakePasswordService } from "./authFakes";
import { InMemoryCredentialStateRepository } from "./InMemoryCredentialStateRepository";
import { InMemoryLoginAttemptRepository } from "./InMemoryLoginAttemptRepository";
import { InMemoryRevokedTokenRepository } from "./InMemoryRevokedTokenRepository";
import { InMemoryRoleRepository } from "./InMemoryRoleRepository";
import { InMemoryUserRepository } from "./InMemoryUserRepository";

export const SECURITY_ORIGIN = "https://procurement.example.org";
export const GOOD_PASSWORD = "correct horse battery";
export const FIXED_TEMP_PASSWORD = "Temp-Pass-Fixed-123";
type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";

/**
 * IN-MEMORY world for the Stage 11 tests (NOT MongoDB): the REAL routes, controllers, guard, JWT service and use cases, with the new credential-state
 * and login-attempt repositories injected, and ONE controllable clock shared by the token service and the use cases.
 */
export async function createSecurityWorld() {
  const clock = { now: new Date("2026-06-01T10:00:00Z") };
  const settings: JwtSettings = { secret: `${generateId()}${generateId()}`, issuer: "procurement-system", audience: "procurement-system-api", accessTokenTtlSeconds: 3600, secretSource: "environment" };
  const users = new InMemoryUserRepository();
  const roles = new InMemoryRoleRepository();
  await new SeedRolesUseCase(roles).execute();
  const passwords = new FakePasswordService();
  const credentials = new InMemoryCredentialStateRepository();
  const attempts = new InMemoryLoginAttemptRepository();
  const revoked = new InMemoryRevokedTokenRepository();
  const tokens = new JwtTokenService(() => settings, revoked, { now: () => clock.now });
  const now = () => clock.now;
  const cookie = { name: SESSION_COOKIE_NAME, secure: true };
  const options = { cookie, allowedOrigin: () => SECURITY_ORIGIN, logger: { logError: () => undefined }, now };
  const getCurrentUser = new GetCurrentUserUseCase(users, roles, credentials);
  const sessions = new SessionAuthenticator(new AuthenticateSessionUseCase(tokens, getCurrentUser), cookie);
  const authorize = new AuthorizeUseCase(users, roles);
  const guard = new AuthorizationGuard(sessions, authorize);
  const login = new LoginUseCase(users, roles, passwords, tokens, attempts, now);
  const change = new ChangePasswordUseCase(users, roles, passwords, tokens, credentials, attempts, now);
  const generated: string[] = [];
  const generator = { generate: () => { generated.push(FIXED_TEMP_PASSWORD); return FIXED_TEMP_PASSWORD; } };
  const reset = new ResetUserPasswordUseCase(authorize, users, roles, passwords, generator, credentials, attempts, now);
  const authentication = new AuthenticationController(new RegisterSupplierUseCase(users, roles, passwords), login, new LogoutUseCase(tokens), sessions, options, change);
  const management = new UserManagementController(new UserManagementUseCase(authorize, users, roles), new CreateUserAccountUseCase(users, roles, passwords), guard, options as never, reset);
  // Stage 20: the same sliding-session wrapper the real container applies, driven by the world's controllable clock.
  const renewing = <T extends object>(controller: T): T => withSessionRenewal(controller, { sessions, cookie, now });
  installContainer({ authenticationController: renewing(authentication), userManagementController: renewing(management) } as unknown as Container);

  let counter = 0;
  async function addUser(roleName: RoleName, email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`, password = GOOD_PASSWORD) {
    const role = (await roles.findByName(roleName))!;
    const user = await users.create(User.restore({ userId: generateId(), fullName: "Test User", email, passwordHash: await passwords.hash(password), roleId: role.roleId, status: "Active", createdAt: new Date() }));
    return { userId: user.userId, email };
  }
  /** Calls a real route handler with the Origin header and (optionally) a session cookie. */
  async function call(handler: (request: Request, context: never) => Promise<Response>, cookieHeader: string | null, method: string, path: string, params: Record<string, string> = {}, body?: unknown) {
    const response = await handler(new Request(`${SECURITY_ORIGIN}${path}`, { method, headers: { Origin: SECURITY_ORIGIN, ...(cookieHeader ? { Cookie: cookieHeader } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve(params) } as never);
    let json: { data?: Record<string, unknown>; error?: { code: string; message: string } } = {};
    try { json = await response.json(); } catch { /* empty body */ }
    return { status: response.status, json, headers: response.headers, cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "" };
  }
  const loginRoute = async () => (await import("@/app/api/auth/login/route")).POST;
  const signIn = async (email: string, password = GOOD_PASSWORD) => call(await loginRoute(), null, "POST", "/api/auth/login", {}, { email, password });
  const advance = (seconds: number) => void (clock.now = new Date(clock.now.getTime() + seconds * 1000));
  return { clock, advance, revoked, settings, users, roles, passwords, credentials, attempts, tokens, addUser, call, signIn, generated, dispose: async () => uninstallContainer() };
}
export type SecurityWorld = Awaited<ReturnType<typeof createSecurityWorld>>;
