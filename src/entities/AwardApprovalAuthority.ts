import { InvalidAwardAuthorityDataException, InvalidAwardAuthorityStatusException } from "./exceptions";

/**
 * Award Approval Authority (Stage 6A). An EXISTING public-body official is given explicit, scoped, revocable authority to approve the
 * award of a tender. It is NOT a role and NOT a permission: the four approved roles and the permission matrix are untouched. This
 * class only represents the grant; it does not approve anything (award decisions are a later stage).
 *
 * SCOPE: one assignment covers exactly one tender (`{ type: "Tender", tenderId }`). More tenders need more assignments. There is no
 * wildcard scope. The `type` discriminator leaves room for other scopes later without changing stored data.
 *
 * ORGANIZATION: the project has no organization model, so `organizationId` is always null today. The field exists so organization
 * scoping can be added later; validation fails closed if a grant ever carries an organization that cannot be checked.
 *
 * AUDIT: the project has no audit service; like Contract and Evaluation, the entity keeps its own append-only `events` list
 * (who, when, target official, scope, reason). Revoked grants are kept, never deleted.
 *
 * STATUS: Active → Revoked only. Expiry is NOT a status: an Active grant past `expiresAt` is simply not effective (derived from the
 * clock), and may still be revoked.
 */
export const AWARD_AUTHORITY_STATUSES = ["Active", "Revoked"] as const;
export type AwardAuthorityStatus = (typeof AWARD_AUTHORITY_STATUSES)[number];
export const MAX_REVOCATION_REASON = 1000;
const ID = /^\S{1,100}$/;

export interface AwardAuthorityScope {
  type: "Tender";
  tenderId: string;
}
export interface AwardAuthorityEvent {
  type: "Assigned" | "Revoked";
  at: Date;
  by: string;
  targetUserId: string;
  scope: AwardAuthorityScope;
  expiresAt: Date | null;
  reason: string | null;
}
export interface AwardApprovalAuthorityProps {
  authorityId: string;
  userId: string;
  organizationId: string | null;
  scope: AwardAuthorityScope;
  assignedBy: string;
  assignedAt: Date;
  expiresAt: Date | null;
  status: AwardAuthorityStatus;
  revokedAt: Date | null;
  revokedBy: string | null;
  revocationReason: string | null;
  version: number;
  events: AwardAuthorityEvent[];
}

const validDate = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime());
const copy = (p: AwardApprovalAuthorityProps): AwardApprovalAuthorityProps => ({
  ...p,
  scope: { ...p.scope },
  assignedAt: new Date(p.assignedAt),
  expiresAt: p.expiresAt === null ? null : new Date(p.expiresAt),
  revokedAt: p.revokedAt === null ? null : new Date(p.revokedAt),
  events: p.events.map((e) => ({ ...e, at: new Date(e.at), scope: { ...e.scope }, expiresAt: e.expiresAt === null ? null : new Date(e.expiresAt) })),
});

export class AwardApprovalAuthority {
  #p: AwardApprovalAuthorityProps;
  private constructor(props: AwardApprovalAuthorityProps) {
    this.#p = copy(props);
  }

  static assign(input: { authorityId: string; userId: string; tenderId: string; assignedBy: string; now: Date; expiresAt?: Date | null; organizationId?: string | null }): AwardApprovalAuthority {
    const issues: string[] = [];
    for (const [name, value] of [["authorityId", input?.authorityId], ["userId", input?.userId], ["tenderId", input?.tenderId], ["assignedBy", input?.assignedBy]] as const) {
      if (typeof value !== "string" || !ID.test(value)) issues.push(`${name} is required`);
    }
    if (!validDate(input?.now)) issues.push("the assignment time is invalid");
    const expiresAt = input?.expiresAt ?? null;
    if (expiresAt !== null && !validDate(expiresAt)) issues.push("expiresAt must be a valid date");
    else if (expiresAt !== null && validDate(input.now) && expiresAt.getTime() <= input.now.getTime()) issues.push("expiresAt must be in the future");
    const organizationId = input?.organizationId ?? null;
    if (organizationId !== null && (typeof organizationId !== "string" || !ID.test(organizationId))) issues.push("organizationId is invalid");
    if (issues.length === 0 && input.userId === input.assignedBy) issues.push("an official cannot assign approval authority to themselves");
    if (issues.length > 0) throw new InvalidAwardAuthorityDataException(issues);
    const scope: AwardAuthorityScope = { type: "Tender", tenderId: input.tenderId };
    return new AwardApprovalAuthority({
      authorityId: input.authorityId, userId: input.userId, organizationId, scope, assignedBy: input.assignedBy, assignedAt: input.now, expiresAt,
      status: "Active", revokedAt: null, revokedBy: null, revocationReason: null, version: 1,
      events: [{ type: "Assigned", at: input.now, by: input.assignedBy, targetUserId: input.userId, scope, expiresAt, reason: null }],
    });
  }

  static restore(props: AwardApprovalAuthorityProps): AwardApprovalAuthority {
    return new AwardApprovalAuthority(props);
  }

  /** Active → Revoked, once. A reason is required. Allowed for an expired-but-Active grant (it frees the scope for a new assignment). */
  revoke(by: string, reason: string, now: Date): void {
    if (this.#p.status !== "Active") throw new InvalidAwardAuthorityStatusException(this.#p.status, "revoke");
    const text = typeof reason === "string" ? reason.trim() : "";
    const issues: string[] = [];
    if (typeof by !== "string" || !ID.test(by)) issues.push("the revoking user is required");
    if (text === "" || text.length > MAX_REVOCATION_REASON) issues.push(`a revocation reason of 1 to ${MAX_REVOCATION_REASON} characters is required`);
    if (!validDate(now)) issues.push("the revocation time is invalid");
    if (issues.length > 0) throw new InvalidAwardAuthorityDataException(issues);
    this.#p.status = "Revoked";
    this.#p.revokedAt = new Date(now);
    this.#p.revokedBy = by;
    this.#p.revocationReason = text;
    this.#p.version += 1;
    this.#p.events.push({ type: "Revoked", at: new Date(now), by, targetUserId: this.#p.userId, scope: { ...this.#p.scope }, expiresAt: this.#p.expiresAt, reason: text });
  }

  isExpired(now: Date): boolean {
    return this.#p.expiresAt !== null && this.#p.expiresAt.getTime() <= now.getTime();
  }
  /** Active and not expired at `now`. */
  isEffective(now: Date): boolean {
    return this.#p.status === "Active" && !this.isExpired(now);
  }
  coversTender(tenderId: string): boolean {
    return this.#p.scope.type === "Tender" && this.#p.scope.tenderId === tenderId;
  }

  get authorityId(): string { return this.#p.authorityId; }
  get userId(): string { return this.#p.userId; }
  get organizationId(): string | null { return this.#p.organizationId; }
  get status(): AwardAuthorityStatus { return this.#p.status; }
  get version(): number { return this.#p.version; }
  get tenderId(): string { return this.#p.scope.tenderId; }
  get expiresAt(): Date | null { return this.#p.expiresAt === null ? null : new Date(this.#p.expiresAt); }

  toProps(): AwardApprovalAuthorityProps {
    return copy(this.#p);
  }
  toJSON(now?: Date) {
    const p = copy(this.#p);
    return { ...p, ...(now ? { effective: this.isEffective(now), expired: this.isExpired(now) } : {}) };
  }
}
