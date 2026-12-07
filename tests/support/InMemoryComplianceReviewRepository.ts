import type { ComplianceReview, RowKind } from "@/entities/ComplianceReview";
import type { ComplianceReviewRepositoryInterface } from "@/interfaces/repositories/ComplianceReviewRepositoryInterface";

export class InMemoryComplianceReviewRepository implements ComplianceReviewRepositoryInterface {
  readonly #rows = new Map<string, ComplianceReview>();
  async upsert(r: ComplianceReview) { this.#rows.set(`${r.bidId}|${r.kind}|${r.index}`, { ...r }); return r; }
  async findByBid(bidId: string) { return [...this.#rows.values()].filter((r) => r.bidId === bidId).map((r) => ({ ...r })); }
  async find(bidId: string, kind: RowKind, index: number) { const r = this.#rows.get(`${bidId}|${kind}|${index}`); return r ? { ...r } : null; }
}
