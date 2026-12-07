import { Award } from "@/entities/Award";
import { DuplicateAwardException } from "@/entities/exceptions";
import { normalizeAwardPaging, type AwardFilters, type AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";

const clone = (a: Award) => Award.restore(a.toProps());

/** In-memory double with the same atomic guarantee as the Mongo repository: one PendingApproval award per tender. */
export class InMemoryAwardRepository implements AwardRepositoryInterface {
  private readonly rows = new Map<string, Award>();
  async create(award: Award) {
    if ([...this.rows.values()].some((r) => r.toProps().evaluationReportId === award.toProps().evaluationReportId)) throw new DuplicateAwardException();
    if (award.status === "PendingApproval" && [...this.rows.values()].some((r) => r.status === "PendingApproval" && r.tenderId === award.tenderId)) throw new DuplicateAwardException();
    this.rows.set(award.awardId, clone(award));
    return clone(award);
  }
  /** Test-support only (used by InMemoryAwardDecisionRepository): version-conditional replace, like the Mongo record() step 1. */
  replaceIfPending(award: Award, expectedVersion: number): boolean {
    const stored = this.rows.get(award.awardId);
    if (!stored || stored.version !== expectedVersion || stored.status !== "PendingApproval") return false;
    this.rows.set(award.awardId, clone(award));
    return true;
  }
  /** Test-support: puts back a previously read copy (the compensating write). */
  /** Test-support: a copy of the stored award, or undefined. */
  peek(id: string): Award | undefined { const a = this.rows.get(id); return a ? clone(a) : undefined; }
  ids(): string[] { return [...this.rows.keys()]; }
  forceRestore(award: Award): void { this.rows.set(award.awardId, clone(award)); }
  async findById(id: string) { const r = this.rows.get(id); return r ? clone(r) : null; }
  async findByTenderId(tenderId: string) {
    const r = [...this.rows.values()].filter((x) => x.tenderId === tenderId).sort((a, b) => b.toProps().createdAt.getTime() - a.toProps().createdAt.getTime())[0];
    return r ? clone(r) : null;
  }
  async findAll(filters: AwardFilters = {}) {
    const { limit, skip } = normalizeAwardPaging(filters);
    return [...this.rows.values()]
      .filter((r) => (filters.tenderId === undefined || r.tenderId === filters.tenderId) && (filters.selectedSupplierId === undefined || r.selectedSupplierId === filters.selectedSupplierId) && (filters.status === undefined || r.status === filters.status))
      .sort((a, b) => b.toProps().createdAt.getTime() - a.toProps().createdAt.getTime() || a.awardId.localeCompare(b.awardId))
      .slice(skip, skip + limit).map(clone);
  }
}
