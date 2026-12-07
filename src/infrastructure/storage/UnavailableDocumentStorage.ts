import { DocumentStorageException } from "@/entities/exceptions";
import type { DocumentStorageInterface } from "@/interfaces/services/DocumentStorageInterface";

/** Used when document storage is misconfigured: every document operation fails safely (503); the rest of the system keeps working. */
export class UnavailableDocumentStorage implements DocumentStorageInterface {
  put(): Promise<void> { return Promise.reject(new DocumentStorageException({ details: { reason: "storage not configured" } })); }
  get(): Promise<Uint8Array | null> { return Promise.reject(new DocumentStorageException({ details: { reason: "storage not configured" } })); }
  delete(): Promise<void> { return Promise.reject(new DocumentStorageException({ details: { reason: "storage not configured" } })); }
}
