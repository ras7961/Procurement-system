/**
 * Stage 8: where document BYTES live. Keys are server-generated (`newDocumentStorageKey`) and never derived from client input;
 * an implementation must refuse any key that is not exactly 32 lowercase hex characters. Provider configuration (directory,
 * bucket...) belongs to the implementation, never to the metadata repository.
 *  - put: all-or-nothing. After a failure nothing readable remains under the key.
 *  - get: the bytes, or null when the key holds nothing.
 *  - delete: idempotent (a missing key is fine).
 */
export interface DocumentStorageInterface {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}
export const DOCUMENT_STORAGE_KEY_PATTERN = /^[a-f0-9]{32}$/;
