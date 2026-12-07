import { DocumentChangeNotAllowedException, DocumentIntegrityException, DocumentNotFoundException, DocumentRejectedException, InvalidProcurementDocumentException } from "@/entities/exceptions";
import { DOCUMENT_CATEGORIES, DOCUMENT_DESCRIPTION_MAX, ProcurementDocument, type DocumentEntityType } from "@/entities/ProcurementDocument";
import type { DocumentRepositoryInterface } from "@/interfaces/repositories/DocumentRepositoryInterface";
import type { DocumentStorageInterface } from "@/interfaces/services/DocumentStorageInterface";
import { DocumentAccessPolicy } from "./DocumentAccessPolicy";
import { sha256Hex, validateUpload, type ValidatedFile } from "./DocumentFileValidator";

/** What the API returns. No storage key, no storage path, no uploader id. */
export interface DocumentDto {
  documentId: string;
  seriesId: string;
  version: number;
  isCurrent: boolean;
  versionCount: number;
  entityType: DocumentEntityType;
  entityId: string;
  category: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  description: string | null;
  status: "Active";
  uploadedByMe: boolean;
  uploadedAt: string;
}
export interface DocumentDownload { bytes: Uint8Array; filename: string; mimeType: string; sizeBytes: number }
/** One line of the document audit trail. Identifiers, versions and reason codes only: never file names, descriptions or content. */
export type DocumentAuditEvent = {
  event: "uploaded" | "versioned" | "downloaded" | "deleted" | "description_updated" | "refused" | "denied" | "failed" | "integrity_failed";
  operation?: "upload" | "version" | "list" | "get" | "download" | "description" | "delete";
  documentId?: string; entityType?: string; entityId?: string; version?: number; actingUserId?: string; reason?: string;
};
/** Most records (documents + versions, deleted ones included: soft delete keeps the bytes) one procurement record may hold. */
export const MAX_DOCUMENT_RECORDS_PER_ENTITY = 200;

export interface UploadInput {
  actingUserId: string;
  entityType: unknown;
  entityId: unknown;
  category: unknown;
  filename: unknown;
  declaredMimeType: string | null;
  bytes: Uint8Array;
  description?: unknown;
}

function cleanDescription(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new InvalidProcurementDocumentException(["description must be text"]);
   
  const text = value.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g, "").trim();
  if (text.length > DOCUMENT_DESCRIPTION_MAX) throw new InvalidProcurementDocumentException([`description must be at most ${DOCUMENT_DESCRIPTION_MAX} characters`]);
  return text === "" ? null : text;
}

/**
 * Stage 8 application operations for procurement documents. It never touches procurement state (tenders, bids, evaluations, awards,
 * contracts are only READ, through DocumentAccessPolicy), so a document failure can never change a procurement decision.
 *
 * Upload order (nothing is half-done): authorize + check entity state -> validate the file -> write the bytes under a fresh random key
 * -> insert the metadata. If the insert fails the bytes are removed again (compensation); if THAT fails too the orphan is logged
 * (a private, unreferenced file; no record points at it). If the bytes cannot be written, no record is created.
 * Versions: a new upload for an existing document is a NEW record (version n+1); old versions and their bytes are kept.
 * Delete: soft. The whole series is marked Deleted; bytes are kept (retention is an open policy decision).
 */
export class DocumentManagementUseCase {
  constructor(
    private readonly documents: DocumentRepositoryInterface,
    private readonly storage: DocumentStorageInterface,
    private readonly access: DocumentAccessPolicy,
    private readonly maxFileBytes: number,
    private readonly clock: () => Date = () => new Date(),
    private readonly audit: (event: DocumentAuditEvent) => void = () => undefined,
    private readonly onOrphan: (error: unknown) => void = () => undefined,
  ) {}

  /** Auditing must never change the outcome of an operation: a failing sink is swallowed. */
  #emit(event: DocumentAuditEvent): void {
    try { this.audit(event); } catch { /* never let the log break a document operation */ }
  }

  async upload(input: UploadInput): Promise<DocumentDto> {
    const entityType = this.#entityType(input.entityType);
    const category = this.#category(entityType, input.category);
    const recheck = () => this.access.assertMayWrite(input.actingUserId, entityType, input.entityId, "upload");
    await this.#guard(input.actingUserId, "refused", "upload", entityType, input.entityId, recheck);
    const description = cleanDescription(input.description);
    const file = await validateUpload({ filename: input.filename, declaredMimeType: input.declaredMimeType, bytes: input.bytes, maxBytes: this.maxFileBytes });
    await this.#assertQuota(entityType, input.entityId as string);
    const documentId = globalThis.crypto.randomUUID();
    const record = await this.#store("upload", { documentId, seriesId: documentId, version: 1, entityType, entityId: input.entityId as string, category, description, file, bytes: input.bytes, uploadedBy: input.actingUserId }, recheck);
    this.#emit({ event: "uploaded", operation: "upload", documentId: record.documentId, entityType, entityId: input.entityId as string, version: 1, actingUserId: input.actingUserId });
    return this.#dto(record, input.actingUserId, 1);
  }

  /** Early check used before a large body is read: may this user upload to this entity right now? Same rule `upload` applies. */
  async assertMayUpload(input: { actingUserId: string; entityType: unknown; entityId: unknown }): Promise<void> {
    const entityType = this.#entityType(input.entityType);
    await this.access.assertMayWrite(input.actingUserId, entityType, input.entityId, "upload");
  }

  async uploadNewVersion(input: Omit<UploadInput, "entityType" | "entityId" | "category"> & { documentId: unknown }): Promise<DocumentDto> {
    const { doc, current } = await this.#loadWritable(input.actingUserId, input.documentId, "version");
    const description = cleanDescription(input.description);
    const file = await validateUpload({ filename: input.filename, declaredMimeType: input.declaredMimeType, bytes: input.bytes, maxBytes: this.maxFileBytes });
    await this.#assertQuota(current.entityType, current.entityId);
    const series = await this.documents.findBySeries(current.seriesId);
    const next = Math.max(...series.map((d) => d.toProps().version)) + 1;
    const props = current.toProps();
    const documentId = globalThis.crypto.randomUUID();
    const recheck = () => this.access.assertMayWrite(input.actingUserId, doc.entityType, doc.entityId, "version", doc.uploadedBy);
    const record = await this.#store("version", { documentId, seriesId: props.seriesId, version: next, entityType: props.entityType, entityId: props.entityId, category: props.category, description: description ?? props.description, file, bytes: input.bytes, uploadedBy: input.actingUserId }, recheck);
    this.#emit({ event: "versioned", operation: "version", documentId: record.documentId, entityType: props.entityType, entityId: props.entityId, version: next, actingUserId: input.actingUserId });
    return this.#dto(record, input.actingUserId, series.filter((d) => !d.isDeleted).length + 1);
  }

  async list(input: { actingUserId: string; entityType: unknown; entityId: unknown; includeHistory?: boolean }): Promise<{ documents: DocumentDto[] }> {
    const entityType = this.#entityType(input.entityType);
    await this.#guard(input.actingUserId, "denied", "list", entityType, input.entityId, () => this.access.assertMayRead(input.actingUserId, entityType, input.entityId));
    const all = await this.documents.findByEntity(entityType, input.entityId as string);
    const counts = new Map<string, number>();
    const latest = new Map<string, ProcurementDocument>();
    for (const d of all) {
      counts.set(d.seriesId, (counts.get(d.seriesId) ?? 0) + 1);
      const best = latest.get(d.seriesId);
      if (best === undefined || d.version > best.version) latest.set(d.seriesId, d);
    }
    const firstUpload = (seriesId: string) => Math.min(...all.filter((d) => d.seriesId === seriesId).map((d) => d.toProps().uploadedAt.getTime()));
    const byOriginalUpload = (a: ProcurementDocument, b: ProcurementDocument) => firstUpload(a.seriesId) - firstUpload(b.seriesId) || a.seriesId.localeCompare(b.seriesId) || a.version - b.version;
    const shown = (input.includeHistory === true ? [...all] : [...latest.values()]).sort(byOriginalUpload);
    return { documents: shown.map((d) => this.#dto(d, input.actingUserId, counts.get(d.seriesId) ?? 1, latest.get(d.seriesId)?.documentId === d.documentId)) };
  }

  async get(input: { actingUserId: string; documentId: unknown }): Promise<{ document: DocumentDto; versions: DocumentDto[] }> {
    const doc = await this.#loadReadable(input.actingUserId, input.documentId, "get");
    const series = (await this.documents.findBySeries(doc.seriesId)).filter((d) => !d.isDeleted);
    const latest = series[series.length - 1]!;
    const dto = (d: ProcurementDocument) => this.#dto(d, input.actingUserId, series.length, d.documentId === latest.documentId);
    return { document: dto(doc), versions: series.map(dto) };
  }

  async download(input: { actingUserId: string; documentId: unknown }): Promise<DocumentDownload> {
    const doc = await this.#loadReadable(input.actingUserId, input.documentId, "download");
    const p = doc.toProps();
    const where = { operation: "download" as const, documentId: p.documentId, entityType: p.entityType, entityId: p.entityId, version: p.version, actingUserId: input.actingUserId };
    let bytes: Uint8Array | null;
    try { bytes = await this.storage.get(p.storageKey); } catch (error) { this.#emit({ ...where, event: "failed", reason: (error as { code?: string })?.code ?? "error" }); throw error; }
    if (bytes === null || bytes.length !== p.sizeBytes || (await sha256Hex(bytes)) !== p.sha256) {
      const reason = bytes === null ? "missing" : "checksum mismatch";
      this.#emit({ ...where, event: "integrity_failed", reason });
      throw new DocumentIntegrityException({ details: { documentId: p.documentId, reason } });
    }
    this.#emit({ ...where, event: "downloaded" });
    return { bytes, filename: p.originalFilename, mimeType: p.mimeType, sizeBytes: p.sizeBytes };
  }

  async updateDescription(input: { actingUserId: string; documentId: unknown; description: unknown }): Promise<DocumentDto> {
    const description = cleanDescription(input.description);
    const { doc } = await this.#loadWritable(input.actingUserId, input.documentId, "version");
    const updated = await this.documents.updateDescription(doc.documentId, description);
    if (updated === null) throw new DocumentNotFoundException();
    this.#emit({ event: "description_updated", operation: "description", documentId: doc.documentId, entityType: doc.entityType, entityId: doc.entityId, version: doc.version, actingUserId: input.actingUserId });
    return this.#dto(updated, input.actingUserId, (await this.documents.findBySeries(doc.seriesId)).filter((d) => !d.isDeleted).length);
  }

  async delete(input: { actingUserId: string; documentId: unknown }): Promise<{ deleted: true }> {
    // allowDeleted: a delete that stopped part-way leaves some versions Deleted and some Active. Retrying with ANY id of the series (even one
    // that is already Deleted) finishes the job; a series with nothing Active left answers "not found" like any deleted document.
    const { doc } = await this.#loadWritable(input.actingUserId, input.documentId, "delete", true);
    const now = this.clock();
    try {
      for (const version of await this.documents.findBySeries(doc.seriesId)) {
        if (!version.isDeleted) await this.documents.markDeleted(version.documentId, input.actingUserId, now); // oldest first: the newest stays visible until the last step
      }
    } catch (error) {
      this.#emit({ event: "failed", operation: "delete", documentId: doc.documentId, entityType: doc.entityType, entityId: doc.entityId, actingUserId: input.actingUserId, reason: (error as { code?: string })?.code ?? "error" });
      throw error;
    }
    this.#emit({ event: "deleted", operation: "delete", documentId: doc.documentId, entityType: doc.entityType, entityId: doc.entityId, actingUserId: input.actingUserId });
    return { deleted: true };
  }

  // ───────────── internals ─────────────
  #entityType(value: unknown): DocumentEntityType {
    if (!DocumentAccessPolicy.isEntityType(value)) throw new DocumentRejectedException("CATEGORY_NOT_ALLOWED", "The document entity type is not supported.", 400);
    return value;
  }
  #category(entityType: DocumentEntityType, value: unknown): string {
    if (typeof value !== "string" || !DOCUMENT_CATEGORIES[entityType].includes(value)) throw new DocumentRejectedException("CATEGORY_NOT_ALLOWED", `The category is not allowed for ${entityType} documents.`, 400);
    return value;
  }

  /** Runs an authorization check; a refusal is audited (who, what, which record, which reason code) and rethrown unchanged. */
  async #guard(actingUserId: string, event: "refused" | "denied", operation: NonNullable<DocumentAuditEvent["operation"]>, entityType: DocumentEntityType, entityId: unknown, run: () => Promise<void>): Promise<void> {
    try { await run(); } catch (error) {
      this.#emit({ event, operation, entityType, ...(typeof entityId === "string" ? { entityId } : {}), actingUserId, reason: (error as { code?: string })?.code ?? "error" });
      throw error;
    }
  }

  /** Soft delete keeps the bytes, so deleted records count too: delete-and-reupload cannot be used to fill the storage. */
  async #assertQuota(entityType: DocumentEntityType, entityId: string): Promise<void> {
    const records = await this.documents.findByEntity(entityType, entityId, { includeDeleted: true });
    if (records.length >= MAX_DOCUMENT_RECORDS_PER_ENTITY) throw new DocumentChangeNotAllowedException(`this record already holds the maximum of ${MAX_DOCUMENT_RECORDS_PER_ENTITY} documents and versions`);
  }

  async #loadRecord(documentId: unknown): Promise<ProcurementDocument> {
    if (typeof documentId !== "string" || !/^\S{1,100}$/.test(documentId)) throw new DocumentNotFoundException();
    const doc = await this.documents.findById(documentId);
    if (doc === null || doc.isDeleted) throw new DocumentNotFoundException();
    return doc;
  }
  async #loadReadable(actingUserId: string, documentId: unknown, operation: "get" | "download"): Promise<ProcurementDocument> {
    const doc = await this.#loadRecord(documentId);
    await this.#guard(actingUserId, "denied", operation, doc.entityType, doc.entityId, () => this.access.assertMayRead(actingUserId, doc.entityType, doc.entityId));
    return doc;
  }
  async #loadWritable(actingUserId: string, documentId: unknown, operation: "version" | "delete", allowDeleted = false): Promise<{ doc: ProcurementDocument; current: ProcurementDocument }> {
    let doc: ProcurementDocument;
    if (allowDeleted && typeof documentId === "string" && /^\S{1,100}$/.test(documentId)) {
      const found = await this.documents.findById(documentId);
      if (found === null) throw new DocumentNotFoundException();
      doc = found;
    } else doc = await this.#loadRecord(documentId);
    const series = (await this.documents.findBySeries(doc.seriesId)).filter((d) => !d.isDeleted);
    if (series.length === 0) throw new DocumentNotFoundException(); // nothing Active in this series (an unknown id and a fully deleted series look the same)
    await this.#guard(actingUserId, "denied", operation, doc.entityType, doc.entityId, () => this.access.assertMayRead(actingUserId, doc.entityType, doc.entityId)); // you must be able to SEE it before you can change it
    await this.#guard(actingUserId, "refused", operation, doc.entityType, doc.entityId, () => this.access.assertMayWrite(actingUserId, doc.entityType, doc.entityId, operation, doc.uploadedBy));
    return { doc, current: series[series.length - 1]! };
  }

  async #store(operation: "upload" | "version", a: { documentId: string; seriesId: string; version: number; entityType: DocumentEntityType; entityId: string; category: string; description: string | null; file: ValidatedFile; bytes: Uint8Array; uploadedBy: string }, recheck: () => Promise<void>): Promise<ProcurementDocument> {
    const storageKey = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    const record = ProcurementDocument.create({
      documentId: a.documentId, seriesId: a.seriesId, version: a.version, entityType: a.entityType, entityId: a.entityId, category: a.category,
      originalFilename: a.file.displayName, storageKey, mimeType: a.file.mimeType, sizeBytes: a.file.sizeBytes, sha256: a.file.sha256,
      description: a.description, uploadedBy: a.uploadedBy, uploadedAt: this.clock(),
    });
    const who = { operation, entityType: a.entityType, entityId: a.entityId, version: a.version, actingUserId: a.uploadedBy };
    const removeBytes = () => this.storage.delete(storageKey).catch((cleanupError) => this.onOrphan(cleanupError));
    try {
      await this.storage.put(storageKey, a.bytes); // failure: nothing was written, no record exists
    } catch (error) {
      this.#emit({ ...who, event: "failed", reason: (error as { code?: string })?.code ?? "error" });
      throw error;
    }
    try {
      // The rules (deadline, tender status, ...) are checked again NOW: the bytes may have taken a while and the situation may have changed.
      await recheck();
    } catch (error) {
      await removeBytes();
      this.#emit({ ...who, event: "refused", reason: (error as { code?: string })?.code ?? "error" });
      throw error;
    }
    try {
      return await this.documents.create(record);
    } catch (error) {
      // The failure may be ambiguous (e.g. a timeout AFTER the insert was applied). Never delete bytes a saved record points at.
      let saved: ProcurementDocument | null;
      try { saved = await this.documents.findById(a.documentId); } catch (lookupError) {
        this.onOrphan(lookupError); // unknown outcome: keep the bytes (an unreferenced file is harmless, a record without bytes is not)
        this.#emit({ ...who, event: "failed", documentId: a.documentId, reason: "metadata outcome unknown" });
        throw error;
      }
      if (saved !== null) return saved; // it was saved after all
      await removeBytes(); // compensation: definitely no record
      this.#emit({ ...who, event: "failed", reason: (error as { code?: string })?.code ?? "error" });
      throw error;
    }
  }

  #dto(d: ProcurementDocument, viewerId: string, versionCount: number, isCurrent = true): DocumentDto {
    const p = d.toProps();
    return {
      documentId: p.documentId, seriesId: p.seriesId, version: p.version, isCurrent, versionCount, entityType: p.entityType, entityId: p.entityId, category: p.category,
      originalFilename: p.originalFilename, mimeType: p.mimeType, sizeBytes: p.sizeBytes, sha256: p.sha256, description: p.description, status: "Active",
      uploadedByMe: p.uploadedBy === viewerId, uploadedAt: p.uploadedAt.toISOString(),
    };
  }
}
