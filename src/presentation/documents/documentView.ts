import { DOCUMENT_CATEGORIES, DOCUMENT_ENTITY_TYPES, type DocumentEntityType } from "@/entities/ProcurementDocument";

/** Display types and pure helpers for the document panel (no React, no fetch). Server-side authorization is the only real gate. */
export interface DocumentItem {
  documentId: string;
  version: number;
  versionCount: number;
  isCurrent: boolean;
  category: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  description: string | null;
  uploadedByMe: boolean;
  uploadedAt: string;
}
export type DocumentsScreen =
  | { kind: "loading" }
  | { kind: "signedOut" }
  | { kind: "unavailable" }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "list"; items: DocumentItem[] };

export const ENTITY_LABELS: Record<DocumentEntityType, string> = {
  tender: "Tender", supplier: "Supplier profile", bid: "Bid", evaluation: "Evaluation", award: "Award", contract: "Contract", milestone: "Contract milestone", request: "Procurement request",
};
export const ACCEPT_ATTRIBUTE = ".pdf,.docx,.xlsx,.csv,.jpg,.jpeg,.png";

export function isEntityType(value: unknown): value is DocumentEntityType {
  return typeof value === "string" && (DOCUMENT_ENTITY_TYPES as readonly string[]).includes(value);
}
export const categoriesFor = (entityType: DocumentEntityType): readonly string[] => DOCUMENT_CATEGORIES[entityType];
export const categoryLabel = (category: string): string => { const t = category.replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
export const downloadHref = (documentId: string) => `/api/documents/${encodeURIComponent(documentId)}/content`;

function toItem(raw: unknown): DocumentItem | null {
  const d = raw as Record<string, unknown> | null;
  if (d === null || typeof d !== "object" || typeof d.documentId !== "string" || typeof d.originalFilename !== "string") return null;
  return {
    documentId: d.documentId, version: Number(d.version) || 1, versionCount: Number(d.versionCount) || 1, isCurrent: d.isCurrent !== false,
    category: String(d.category ?? ""), originalFilename: d.originalFilename, mimeType: String(d.mimeType ?? ""), sizeBytes: Number(d.sizeBytes) || 0,
    description: typeof d.description === "string" ? d.description : null, uploadedByMe: d.uploadedByMe === true, uploadedAt: String(d.uploadedAt ?? ""),
  };
}
/** 401 -> signed out; 403/404 -> unavailable (the server does not say which); other failures -> a fixed message. */
export function screenFromResponse(status: number, body: unknown): DocumentsScreen {
  if (status === 401) return { kind: "signedOut" };
  if (status === 403 || status === 404) return { kind: "unavailable" };
  const list = (body as { success?: boolean; data?: { documents?: unknown } } | null)?.data?.documents;
  if (status !== 200 || !Array.isArray(list)) return { kind: "error", message: "Documents could not be loaded. Please try again." };
  const items = list.map(toItem).filter((i): i is DocumentItem => i !== null);
  return items.length === 0 ? { kind: "empty" } : { kind: "list", items };
}
