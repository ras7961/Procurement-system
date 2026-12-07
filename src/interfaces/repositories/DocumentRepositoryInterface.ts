import type { DocumentEntityType, ProcurementDocument } from "@/entities/ProcurementDocument";

/**
 * Stage 8 metadata repository (no file bytes). Unique indexes decide races:
 *  - (seriesId, version) is unique, so two concurrent "new version" requests cannot both become the same version;
 *  - storageKey is unique.
 * `findByEntity` returns the records of one entity, oldest first. Deleted ones are included only when asked (`includeDeleted`).
 * `markDeleted` and `updateDescription` are single conditional updates (only an Active record); they return null when nothing matched.
 */
export interface DocumentRepositoryInterface {
  create(document: ProcurementDocument): Promise<ProcurementDocument>;
  findById(documentId: string): Promise<ProcurementDocument | null>;
  findByEntity(entityType: DocumentEntityType, entityId: string, options?: { includeDeleted?: boolean }): Promise<ProcurementDocument[]>;
  /** Every version of one logical document, oldest first (deleted ones included). */
  findBySeries(seriesId: string): Promise<ProcurementDocument[]>;
  markDeleted(documentId: string, deletedBy: string, now: Date): Promise<ProcurementDocument | null>;
  updateDescription(documentId: string, description: string | null): Promise<ProcurementDocument | null>;
}
