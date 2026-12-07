import { ProcurementRequest } from "@/entities/ProcurementRequest";
import { ProcurementRequestModifiedException, ProcurementRequestNotFoundException, ProcurementRequestRepositoryException } from "@/entities/exceptions";
import { normalizeRequestPaging, type ProcurementRequestFilters, type ProcurementRequestRepositoryInterface } from "@/interfaces/repositories/ProcurementRequestRepositoryInterface";

export class InMemoryProcurementRequestRepository implements ProcurementRequestRepositoryInterface {
  readonly #rows = new Map<string, ReturnType<ProcurementRequest["toProps"]>>();
  async create(r: ProcurementRequest) {
    if (this.#rows.has(r.requestId)) throw new ProcurementRequestRepositoryException();
    this.#rows.set(r.requestId, r.toProps());
    return ProcurementRequest.restore(r.toProps());
  }
  async findById(id: string) { const p = this.#rows.get(id); return p ? ProcurementRequest.restore(p) : null; }
  async findAll(f?: ProcurementRequestFilters) {
    const { limit, skip } = normalizeRequestPaging(f);
    const statuses = f?.status === undefined ? null : Array.isArray(f.status) ? f.status : [f.status];
    return [...this.#rows.values()]
      .filter((p) => (statuses === null || (statuses as readonly string[]).includes(p.status)) && (f?.brokerId === undefined || p.brokerId === f.brokerId) && (f?.requestedBy === undefined || p.requestedBy === f.requestedBy))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.requestId.localeCompare(b.requestId))
      .slice(skip, skip + limit).map((p) => ProcurementRequest.restore(p));
  }
  async update(r: ProcurementRequest, c: { expectedVersion: number }) {
    const current = this.#rows.get(r.requestId);
    if (!current) throw new ProcurementRequestNotFoundException();
    if (current.version !== c.expectedVersion) throw new ProcurementRequestModifiedException();
    this.#rows.set(r.requestId, r.toProps());
    return ProcurementRequest.restore(r.toProps());
  }
}
