import { InvalidProcurementDocumentException } from "./exceptions/DocumentExceptions";

/**
 * Stage 8 document metadata (the bytes live in DocumentStorageInterface, never in this record or in MongoDB).
 * Named ProcurementDocument so it never clashes with the DOM `Document` type.
 *
 * Versioning: every upload is one record. A "series" is one logical document (seriesId = the documentId of its first version); a new
 * version is a NEW record with the next version number. Older versions are never overwritten. The CURRENT version is the highest
 * non-deleted one; it is derived, not stored, so a crash can never leave two "current" versions.
 * Deletion is soft: status becomes Deleted, the record and the stored bytes stay (retention policy is an open institutional decision).
 * Access classification is not stored: it is derived from entityType + category by the server (see DocumentAccessPolicy).
 */
export const DOCUMENT_ENTITY_TYPES = ["tender", "supplier", "bid", "evaluation", "award", "contract", "milestone", "request"] as const;
export type DocumentEntityType = (typeof DOCUMENT_ENTITY_TYPES)[number];

/** The categories each entity type accepts. Anything else is refused; the client cannot invent categories. */
export const DOCUMENT_CATEGORIES: Readonly<Record<DocumentEntityType, readonly string[]>> = {
  tender: ["specification", "terms_and_conditions", "technical_requirements", "attachment", "amendment"],
  supplier: ["business_registration", "qualification", "certificate", "other_supporting"],
  bid: ["technical_proposal", "financial_proposal", "compliance", "attachment"],
  evaluation: ["evaluation_supporting"],
  award: ["award_supporting"],
  contract: ["signed_contract", "attachment", "amendment", "supporting"],
  milestone: ["delivery_evidence", "progress_report", "supporting"],
  request: ["supporting", "budget_approval"],
};

export const DOCUMENT_STATUSES = ["Active", "Deleted"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_DESCRIPTION_MAX = 500;
export const DOCUMENT_FILENAME_MAX = 150;
const STORAGE_KEY = /^[a-f0-9]{32}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const ID = /^\S{1,100}$/;

export interface ProcurementDocumentProps {
  documentId: string;
  seriesId: string;
  version: number;
  entityType: DocumentEntityType;
  entityId: string;
  category: string;
  /** Normalized for DISPLAY only; never used as a path. */
  originalFilename: string;
  /** Server-generated random key. Internal: never leaves the server. */
  storageKey: string;
  /** Determined by the server from the file CONTENT, never from the client. */
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  description: string | null;
  status: DocumentStatus;
  uploadedBy: string;
  uploadedAt: Date;
  deletedBy: string | null;
  deletedAt: Date | null;
}

export class ProcurementDocument {
  readonly #p: ProcurementDocumentProps;
  private constructor(p: ProcurementDocumentProps) { this.#p = p; }

  static #validate(p: ProcurementDocumentProps): void {
    const issues: string[] = [];
    for (const f of ["documentId", "seriesId", "entityId", "uploadedBy"] as const) if (typeof p?.[f] !== "string" || !ID.test(p[f])) issues.push(`${f} is invalid`);
    if (!Number.isInteger(p?.version) || p.version < 1) issues.push("version must be a positive integer");
    if (!(DOCUMENT_ENTITY_TYPES as readonly string[]).includes(p?.entityType)) issues.push("entityType is not supported");
    else if (!DOCUMENT_CATEGORIES[p.entityType].includes(p.category)) issues.push("category is not allowed for this entity type");
    if (typeof p?.originalFilename !== "string" || p.originalFilename === "" || p.originalFilename.length > DOCUMENT_FILENAME_MAX) issues.push("originalFilename is invalid");
    if (typeof p?.storageKey !== "string" || !STORAGE_KEY.test(p.storageKey)) issues.push("storageKey is invalid");
    if (typeof p?.mimeType !== "string" || p.mimeType === "") issues.push("mimeType is required");
    if (!Number.isInteger(p?.sizeBytes) || p.sizeBytes < 1) issues.push("sizeBytes must be a positive integer");
    if (typeof p?.sha256 !== "string" || !SHA256.test(p.sha256)) issues.push("sha256 is invalid");
    if (p?.description !== null && (typeof p?.description !== "string" || p.description.length > DOCUMENT_DESCRIPTION_MAX)) issues.push(`description must be at most ${DOCUMENT_DESCRIPTION_MAX} characters`);
    if (!(DOCUMENT_STATUSES as readonly string[]).includes(p?.status)) issues.push("status is invalid");
    if (!(p?.uploadedAt instanceof Date) || Number.isNaN(p.uploadedAt.getTime())) issues.push("uploadedAt is invalid");
    if (p?.status === "Deleted" ? p.deletedAt === null || p.deletedBy === null : p?.deletedAt !== null || p?.deletedBy !== null) issues.push("deletedAt/deletedBy must be set exactly when the document is Deleted");
    if (issues.length > 0) throw new InvalidProcurementDocumentException(issues);
  }

  static create(input: Omit<ProcurementDocumentProps, "status" | "deletedBy" | "deletedAt" | "description"> & { description?: string | null }): ProcurementDocument {
    const props: ProcurementDocumentProps = { ...input, description: input.description ?? null, status: "Active", deletedBy: null, deletedAt: null };
    ProcurementDocument.#validate(props);
    return new ProcurementDocument({ ...props });
  }
  static restore(props: ProcurementDocumentProps): ProcurementDocument {
    ProcurementDocument.#validate(props);
    return new ProcurementDocument({ ...props });
  }

  get documentId() { return this.#p.documentId; }
  get seriesId() { return this.#p.seriesId; }
  get version() { return this.#p.version; }
  get entityType() { return this.#p.entityType; }
  get entityId() { return this.#p.entityId; }
  get category() { return this.#p.category; }
  get storageKey() { return this.#p.storageKey; }
  get status() { return this.#p.status; }
  get uploadedBy() { return this.#p.uploadedBy; }
  get isDeleted() { return this.#p.status === "Deleted"; }
  toProps(): ProcurementDocumentProps { return { ...this.#p }; }
}
