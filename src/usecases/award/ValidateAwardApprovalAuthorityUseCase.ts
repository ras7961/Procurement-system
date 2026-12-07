import { AwardAuthorityDeniedException, type AwardAuthorityDenialReason } from "@/entities/exceptions";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";

/**
 * Decides whether an official currently holds valid award approval authority for a tender. INTERNAL: it has no API endpoint and no
 * caller yet; the future award-decision stage will call it. It never approves anything.
 *
 * Checks, in order, each failing closed with AwardAuthorityDeniedException(reason):
 *   input present and well formed → official exists → account Active and role is not Supplier → tender exists →
 *   an Active authority exists for (official, tender) → not expired at `now` → scope covers the tender →
 *   organization: there is no organization model, so a stored organization that cannot be matched to the requested one denies.
 * Any storage error propagates (it is never turned into a grant).
 */
export class ValidateAwardApprovalAuthorityUseCase {
  constructor(
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly authorities: AwardApprovalAuthorityRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { userId: string; tenderId: string; organizationId?: string | null }) {
    const deny = (reason: AwardAuthorityDenialReason): never => {
      throw new AwardAuthorityDeniedException(reason);
    };
    const valid = (v: unknown): v is string => typeof v === "string" && /^\S{1,100}$/.test(v);
    if (!valid(input?.userId) || !valid(input?.tenderId)) return deny("INVALID_INPUT");
    if (input.organizationId !== undefined && input.organizationId !== null && !valid(input.organizationId)) return deny("INVALID_INPUT");

    const official = await this.users.findById(input.userId);
    if (official === null) return deny("USER_NOT_FOUND");
    const role = official.isActive() ? await this.roles.findById(official.roleId) : null;
    if (!official.isActive() || role === null || role.roleName === "Supplier") return deny("USER_NOT_ELIGIBLE");
    if ((await this.tenders.findById(input.tenderId)) === null) return deny("TENDER_NOT_FOUND");

    const authority = await this.authorities.findActiveByUserAndTender(input.userId, input.tenderId);
    if (authority === null || authority.status !== "Active" || authority.userId !== input.userId) return deny("NO_ACTIVE_AUTHORITY");
    const now = this.now();
    if (authority.isExpired(now)) return deny("AUTHORITY_EXPIRED");
    if (!authority.coversTender(input.tenderId)) return deny("SCOPE_MISMATCH");
    if ((authority.organizationId ?? null) !== (input.organizationId ?? null)) return deny("ORGANIZATION_MISMATCH");

    return { valid: true as const, authorityId: authority.authorityId, userId: authority.userId, tenderId: input.tenderId, expiresAt: authority.expiresAt, validatedAt: now };
  }
}
