import { DocumentStorageException } from "@/entities/exceptions";
import type { DocumentStorageInterface } from "@/interfaces/services/DocumentStorageInterface";

/** IN-MEMORY test double (NOT the local-disk storage) with failure injection. */
export class InMemoryDocumentStorage implements DocumentStorageInterface {
  readonly files = new Map<string, Uint8Array>();
  failPut = false;
  failDelete = false;
  failGet = false;
  /** Test hook: runs after the bytes are stored (to change the world while an upload is in flight). */
  afterPut: (() => void) | null = null;
  async put(key: string, bytes: Uint8Array) { if (this.failPut) throw new DocumentStorageException(); this.files.set(key, new Uint8Array(bytes)); this.afterPut?.(); }
  async get(key: string) { if (this.failGet) throw new DocumentStorageException(); const b = this.files.get(key); return b ? new Uint8Array(b) : null; }
  async delete(key: string) { if (this.failDelete) throw new DocumentStorageException(); this.files.delete(key); }
}
