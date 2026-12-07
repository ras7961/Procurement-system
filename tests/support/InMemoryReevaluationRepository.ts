import { DuplicateReevaluationException, ReevaluationRepositoryException } from "@/entities/exceptions";
import { Reevaluation } from "@/entities/Reevaluation";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";

const copy = (r: Reevaluation) => Reevaluation.restore(r.toProps());
/** In-memory double with the same guarantees as the Mongo repository (atomic unique awardId, (tender, round) and open-per-tender). */
export class InMemoryReevaluationRepository implements ReevaluationRepositoryInterface {
  private readonly rows = new Map<string, Reevaluation>();
  async create(r: Reevaluation) {
    if (this.rows.has(r.reevaluationId)) throw new ReevaluationRepositoryException();
    const all = [...this.rows.values()];
    if (all.some((x) => x.awardId === r.awardId || (x.tenderId === r.tenderId && x.round === r.round) || (x.tenderId === r.tenderId && x.status === "Open" && r.status === "Open"))) throw new DuplicateReevaluationException();
    this.rows.set(r.reevaluationId, copy(r));
    return copy(r);
  }
  async findByAwardId(awardId: string) { const f = [...this.rows.values()].find((x) => x.awardId === awardId); return f ? copy(f) : null; }
  async findOpenByTenderId(tenderId: string) { const f = [...this.rows.values()].find((x) => x.tenderId === tenderId && x.status === "Open"); return f ? copy(f) : null; }
  async findOpen(limit = 200) { return [...this.rows.values()].filter((x) => x.status === "Open").sort((a, b) => a.toProps().initiatedAt.getTime() - b.toProps().initiatedAt.getTime()).slice(0, limit).map(copy); }
  async findByTenderId(tenderId: string) { return [...this.rows.values()].filter((x) => x.tenderId === tenderId).sort((a, b) => a.round - b.round).map(copy); }
  async complete(r: Reevaluation) {
    const stored = this.rows.get(r.reevaluationId);
    if (stored?.status === "Open") { this.rows.set(r.reevaluationId, copy(r)); return copy(r); }
    if (stored?.status === "Completed" && stored.replacementReportId === r.replacementReportId) return copy(stored);
    throw new ReevaluationRepositoryException();
  }
}
