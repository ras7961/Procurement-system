import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { AwardAuthorityModifiedException, AwardAuthorityNotFoundException, DuplicateAwardAuthorityException } from "@/entities/exceptions";
import { normalizeAuthorityPaging, type AwardApprovalAuthorityRepositoryInterface, type AwardAuthorityFilters } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";

const clone = (a: AwardApprovalAuthority) => AwardApprovalAuthority.restore(a.toProps());

/** In-memory double with the same atomic guarantees as the Mongo repository (unique active user+tender, version-conditional revoke). */
export class InMemoryAwardApprovalAuthorityRepository implements AwardApprovalAuthorityRepositoryInterface {
  private readonly rows = new Map<string, AwardApprovalAuthority>();
  async create(authority: AwardApprovalAuthority) {
    if (authority.status === "Active" && [...this.rows.values()].some((r) => r.status === "Active" && r.userId === authority.userId && r.tenderId === authority.tenderId)) throw new DuplicateAwardAuthorityException();
    this.rows.set(authority.authorityId, clone(authority));
    return clone(authority);
  }
  async findById(id: string) { const r = this.rows.get(id); return r ? clone(r) : null; }
  async findActiveByUserAndTender(userId: string, tenderId: string) {
    const r = [...this.rows.values()].find((x) => x.status === "Active" && x.userId === userId && x.tenderId === tenderId);
    return r ? clone(r) : null;
  }
  async findAll(filters: AwardAuthorityFilters = {}) {
    const { limit, skip } = normalizeAuthorityPaging(filters);
    return [...this.rows.values()]
      .filter((r) => (filters.userId === undefined || r.userId === filters.userId) && (filters.tenderId === undefined || r.tenderId === filters.tenderId) && (filters.status === undefined || r.status === filters.status))
      .sort((a, b) => b.toProps().assignedAt.getTime() - a.toProps().assignedAt.getTime() || a.authorityId.localeCompare(b.authorityId))
      .slice(skip, skip + limit).map(clone);
  }
  async revoke(authority: AwardApprovalAuthority, condition: { expectedVersion: number }) {
    const stored = this.rows.get(authority.authorityId);
    if (!stored) throw new AwardAuthorityNotFoundException();
    if (stored.version !== condition.expectedVersion) throw new AwardAuthorityModifiedException();
    this.rows.set(authority.authorityId, clone(authority));
    return clone(authority);
  }
}
