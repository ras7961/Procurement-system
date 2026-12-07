import { DuplicateSupplierAffiliationException } from "@/entities/exceptions";
import { SupplierAffiliation } from "@/entities/SupplierAffiliation";
import { normalizeAffiliationPaging, type SupplierAffiliationRepositoryInterface } from "@/interfaces/repositories/SupplierAffiliationRepositoryInterface";

const copy = (a: SupplierAffiliation) => SupplierAffiliation.restore(a.toProps());
/** In-memory double with the same guarantees as the Mongo repository (atomic unique (supplier, user), stable paging). */
export class InMemorySupplierAffiliationRepository implements SupplierAffiliationRepositoryInterface {
  private readonly rows: SupplierAffiliation[] = [];
  async create(affiliation: SupplierAffiliation) {
    if (this.rows.some((r) => r.supplierId === affiliation.supplierId && r.userId === affiliation.userId)) throw new DuplicateSupplierAffiliationException();
    this.rows.push(copy(affiliation));
    return copy(affiliation);
  }
  async findByUserId(userId: string, paging?: { limit?: number; skip?: number }) { return this.#page((r) => r.userId === userId, paging); }
  async findBySupplierId(supplierId: string, paging?: { limit?: number; skip?: number }) { return this.#page((r) => r.supplierId === supplierId, paging); }
  #page(match: (r: SupplierAffiliation) => boolean, paging?: { limit?: number; skip?: number }) {
    const { limit, skip } = normalizeAffiliationPaging(paging);
    return this.rows.filter(match).sort((a, b) => a.toProps().recordedAt.getTime() - b.toProps().recordedAt.getTime() || a.affiliationId.localeCompare(b.affiliationId)).slice(skip, skip + limit).map(copy);
  }
}
