import { DocumentChangeNotAllowedException } from "@/entities/exceptions";
import { ProcurementDocument, type DocumentEntityType } from "@/entities/ProcurementDocument";
import type { DocumentRepositoryInterface } from "@/interfaces/repositories/DocumentRepositoryInterface";

const copy = (d: ProcurementDocument) => ProcurementDocument.restore(d.toProps());

/** IN-MEMORY test double (NOT MongoDB) with the same uniqueness rules as the real unique indexes. */
export class InMemoryDocumentRepository implements DocumentRepositoryInterface {
  readonly rows = new Map<string, ProcurementDocument>();
  /** Test hook: make the next create() fail (simulates a metadata write failure). */
  failNextCreate = false;
  /** Test hook: the record IS saved, then the call fails (an ambiguous outcome, like a network timeout after the write). */
  failAfterNextCreate = false;
  /** Test hook: fail the Nth markDeleted call from now (1-based), once. */
  failMarkDeletedOnCall: number | null = null;
  /** Test hook: the lookup used to resolve an ambiguous create fails too. */
  failFindById = false;
  #markCalls = 0;
  async create(document: ProcurementDocument) {
    if (this.failNextCreate) { this.failNextCreate = false; throw new Error("simulated metadata failure"); }
    const p = document.toProps();
    if ([...this.rows.values()].some((r) => r.seriesId === p.seriesId && r.toProps().version === p.version)) throw new DocumentChangeNotAllowedException("another version of this document was uploaded at the same time; reload and try again");
    if ([...this.rows.values()].some((r) => r.storageKey === p.storageKey) || this.rows.has(p.documentId)) throw new Error("duplicate");
    this.rows.set(p.documentId, copy(document));
    if (this.failAfterNextCreate) { this.failAfterNextCreate = false; throw new Error("simulated timeout after write"); }
    return copy(document);
  }
  async findById(id: string) { if (this.failFindById) throw new Error("simulated lookup failure"); const r = this.rows.get(id); return r ? copy(r) : null; }
  async findByEntity(entityType: DocumentEntityType, entityId: string, options: { includeDeleted?: boolean } = {}) {
    return [...this.rows.values()].filter((r) => r.entityType === entityType && r.entityId === entityId && (options.includeDeleted || !r.isDeleted))
      .sort((a, b) => a.toProps().uploadedAt.getTime() - b.toProps().uploadedAt.getTime() || a.documentId.localeCompare(b.documentId)).map(copy);
  }
  async findBySeries(seriesId: string) { return [...this.rows.values()].filter((r) => r.seriesId === seriesId).sort((a, b) => a.version - b.version).map(copy); }
  async markDeleted(id: string, by: string, now: Date) {
    this.#markCalls += 1;
    if (this.failMarkDeletedOnCall !== null && this.#markCalls === this.failMarkDeletedOnCall) { this.failMarkDeletedOnCall = null; this.#markCalls = 0; throw new Error("simulated delete failure"); }
    const r = this.rows.get(id);
    if (!r || r.isDeleted) return null;
    const next = ProcurementDocument.restore({ ...r.toProps(), status: "Deleted", deletedBy: by, deletedAt: now });
    this.rows.set(id, next);
    return copy(next);
  }
  async updateDescription(id: string, description: string | null) {
    const r = this.rows.get(id);
    if (!r || r.isDeleted) return null;
    const next = ProcurementDocument.restore({ ...r.toProps(), description });
    this.rows.set(id, next);
    return copy(next);
  }
}
