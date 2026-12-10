import type { AssignAwardApprovalAuthorityUseCase } from "@/usecases/award/AssignAwardApprovalAuthorityUseCase";
import type { RevokeAwardApprovalAuthorityUseCase } from "@/usecases/award/RevokeAwardApprovalAuthorityUseCase";
import type { GetAwardApprovalAuthorityUseCase } from "@/usecases/award/GetAwardApprovalAuthorityUseCase";
import { AWARD_AUTHORITY_STATUSES, type AwardAuthorityStatus } from "@/entities/AwardApprovalAuthority";
import { ApiRequestException, errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parseAssignAuthority, parseRevokeAuthority } from "./awardAuthorityRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.AwardAuthorityController. READS (Stage 6A) need `user:manage` (existing, Administrator only).
 * WRITES (Stage 6E): POST /api/authority-assignments (assign) and POST /api/authority-assignments/[id]/revoke. They need NO role
 * permission and `user:manage` is NOT a substitute: the caller must be an authenticated session user whom the institution's
 * AwardAuthorityPolicyInterface allows (the configured allow-list of named users; CLOSED, i.e. always 403, until configured). The
 * policy and every other rule are enforced inside the use cases. Same-origin (CSRF) check, strict bodies, the acting user is always
 * the session user. There is no award-decision or conflict-query endpoint here.
 */
export class AwardAuthorityController {
  constructor(
    private readonly authorities: GetAwardApprovalAuthorityUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
    private readonly assign?: AssignAwardApprovalAuthorityUseCase,
    private readonly revoke?: RevokeAwardApprovalAuthorityUseCase,
  ) {}

  /** POST /api/authority-assignments   body: { userEmail|userId, tenderId, expiresAt? } */
  assignAuthority(request: Request) {
    return this.#write(request, "assignAwardAuthority", async (actingUserId) => {
      const input = parseAssignAuthority(await readJsonObject(request));
      if (!this.assign) throw new Error("authority assignment is not configured");
      return successResponse(201, { authority: await this.assign.execute({ actingUserId, ...input }) }, "Award approval authority assigned.");
    });
  }

  /** POST /api/authority-assignments/[id]/revoke   body: { reason } */
  revokeAuthority(request: Request, authorityId: string) {
    return this.#write(request, "revokeAwardAuthority", async (actingUserId) => {
      const { reason } = parseRevokeAuthority(await readJsonObject(request));
      if (!this.revoke) throw new Error("authority revocation is not configured");
      return successResponse(200, { authority: await this.revoke.execute({ actingUserId, authorityId, reason }) }, "Award approval authority revoked.");
    });
  }

  async #write(request: Request, name: string, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAuthenticated(request);
      return await run(caller.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }

  /** GET /api/authority-assignments?userId=&tenderId=&status=&limit=&skip= */
  list(request: Request) {
    return this.#run(request, "listAwardAuthorities", async (actingUserId) => {
      const q = new URL(request.url).searchParams;
      const text = (name: string) => {
        const v = q.get(name);
        if (v === null) return undefined;
        if (!/^\S{1,100}$/.test(v)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} is not valid.`);
        return v;
      };
      const status = q.get("status");
      if (status !== null && !(AWARD_AUTHORITY_STATUSES as readonly string[]).includes(status)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: status must be one of: ${AWARD_AUTHORITY_STATUSES.join(", ")}.`);
      const numbers: { limit?: number; skip?: number } = {};
      for (const [name, min, max] of [["limit", 1, 100], ["skip", 0, 1_000_000]] as const) {
        const t = q.get(name);
        if (t === null) continue;
        const v = Number(t);
        if (t.trim() === "" || !Number.isInteger(v) || v < min || v > max) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${name} must be a whole number from ${min} to ${max}.`);
        numbers[name] = v;
      }
      return successResponse(200, await this.authorities.list({ actingUserId, userId: text("userId"), tenderId: text("tenderId"), status: (status ?? undefined) as AwardAuthorityStatus | undefined, ...numbers }), "Award approval authorities retrieved.");
    });
  }

  /** GET /api/authority-assignments/[id] */
  get(request: Request, authorityId: string) {
    return this.#run(request, "getAwardAuthority", async (actingUserId) =>
      successResponse(200, { authority: await this.authorities.getById({ actingUserId, authorityId }) }, "Award approval authority retrieved."),
    );
  }

  async #run(request: Request, name: string, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      const caller = await this.guard.requireAny(request, ["user:manage"]);
      return await run(caller.user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
