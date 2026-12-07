import { z } from "zod";
import { ROLE_NAMES } from "@/entities/Role";
import { USER_STATUSES, type UserStatus } from "@/entities/User";
import { ApiRequestException } from "./apiResponse";
import { MAX_USER_PAGE_SIZE } from "@/usecases/user/UserManagementUseCase";

/** Request validation for the user-management endpoints. Strict: no field can name an actor, a role change, a password hash or a status on creation. */
const statusSchema = z.object({ status: z.enum(USER_STATUSES, { error: () => `status must be one of: ${USER_STATUSES.join(", ")}` }) }).strict();
const createSchema = z.object({ fullName: z.string().trim().min(1).max(100), email: z.string().trim().min(3).max(254), password: z.string().min(1).max(200), roleName: z.enum(ROLE_NAMES) }).strict();

/** Stage 11: name and/or e-mail only. Role, status, password and ids cannot be sent. At least one field is required. */
const profileSchema = z.object({ fullName: z.string().trim().min(1).max(100).optional(), email: z.string().trim().min(3).max(254).optional() }).strict()
  .refine((v) => v.fullName !== undefined || v.email !== undefined, { message: "fullName or email is required" });

function parse<T extends z.ZodType>(schema: T, body: unknown, label: string): z.output<T> {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  const problems = [...new Set(r.error.issues.map((i) => (i.code === "unrecognized_keys" ? "the request contains fields that are not allowed" : `${i.path.map(String).join(".")} ${i.message}`.trim())))];
  throw new ApiRequestException("INVALID_REQUEST", `${label} is invalid: ${problems.join("; ")}.`);
}
export const parseStatusRequest = (body: unknown): { status: UserStatus } => parse(statusSchema, body, "The status request");
export const parseProfileRequest = (body: unknown): { fullName?: string; email?: string } => parse(profileSchema, body, "The profile request");
export const parseCreateUserRequest = (body: unknown) => parse(createSchema, body, "The account request");

export function parseUserListQuery(params: URLSearchParams) {
  const allowed = new Set(["status", "roleName", "search", "limit", "skip"]);
  for (const key of params.keys()) if (!allowed.has(key)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: unknown parameter "${key}".`);
  const status = params.getAll("status");
  if (status.some((s) => !(USER_STATUSES as readonly string[]).includes(s))) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: status must be one or more of: ${USER_STATUSES.join(", ")}.`);
  const roleName = params.get("roleName");
  if (roleName !== null && !(ROLE_NAMES as readonly string[]).includes(roleName)) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: roleName is not a known role.");
  const search = params.get("search");
  if (search !== null && search.length > 100) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: search is too long.");
  const whole = (name: string, min: number, max: number): number | undefined => {
    const t = params.get(name);
    if (t === null) return undefined;
    const n = Number(t);
    if (t.trim() === "" || !Number.isInteger(n) || n < min || n > max) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  return { ...(status.length ? { status: status as UserStatus[] } : {}), ...(roleName ? { roleName } : {}), ...(search ? { search } : {}), ...(whole("limit", 1, MAX_USER_PAGE_SIZE) !== undefined ? { limit: whole("limit", 1, MAX_USER_PAGE_SIZE)! } : {}), ...(whole("skip", 0, 1_000_000) !== undefined ? { skip: whole("skip", 0, 1_000_000)! } : {}) };
}
