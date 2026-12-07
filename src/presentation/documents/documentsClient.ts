import { screenFromResponse, type DocumentsScreen } from "./documentView";

/** Thin browser client over the document API. The session cookie identifies the user; nothing here names an owner, status or storage location. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export interface UploadRequest { url: string; file: Blob; contentType: string; onProgress: (fraction: number) => void }
export type UploadResult = { status: number; body: unknown };
export type Uploader = (request: UploadRequest) => Promise<UploadResult>;

async function readJson(response: Response): Promise<unknown> { try { return await response.json(); } catch { return null; } }
const messageOf = (body: unknown, fallback: string): string => {
  const m = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof m === "string" && m !== "" ? m : fallback;
};

export async function loadDocuments(entityType: string, entityId: string, fetcher: FetchLike = fetch): Promise<DocumentsScreen> {
  try {
    const response = await fetcher(`/api/documents?${new URLSearchParams({ entityType, entityId }).toString()}`, { credentials: "same-origin" });
    return screenFromResponse(response.status, await readJson(response));
  } catch {
    return { kind: "error", message: "Documents could not be loaded. Please try again." };
  }
}

/** XMLHttpRequest is used only because fetch cannot report upload progress. The file goes as the raw body. */
export const xhrUploader: Uploader = ({ url, file, contentType, onProgress }) =>
  new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total); };
    xhr.onload = () => { let body: unknown = null; try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ } resolve({ status: xhr.status, body }); };
    xhr.onerror = () => resolve({ status: 0, body: null });
    xhr.send(file);
  });

export async function uploadDocument(
  input: { entityType: string; entityId: string; category: string; file: File; description: string; replaceDocumentId?: string },
  onProgress: (fraction: number) => void = () => undefined,
  uploader: Uploader = xhrUploader,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const params = new URLSearchParams({ filename: input.file.name });
  if (input.description.trim() !== "") params.set("description", input.description.trim());
  let url: string;
  if (input.replaceDocumentId !== undefined) url = `/api/documents/${encodeURIComponent(input.replaceDocumentId)}/versions?${params.toString()}`;
  else {
    params.set("entityType", input.entityType); params.set("entityId", input.entityId); params.set("category", input.category);
    url = `/api/documents?${params.toString()}`;
  }
  const result = await uploader({ url, file: input.file, contentType: input.file.type || "application/octet-stream", onProgress });
  if (result.status === 201) return { ok: true };
  if (result.status === 0) return { ok: false, message: "The upload could not be completed. Check your connection and try again." };
  if (result.status === 401) return { ok: false, message: "Please sign in again." };
  return { ok: false, message: messageOf(result.body, "The upload was refused.") };
}

export async function deleteDocument(documentId: string, fetcher: FetchLike = fetch): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetcher(`/api/documents/${encodeURIComponent(documentId)}`, { method: "DELETE", credentials: "same-origin" });
    return response.status === 200 ? { ok: true } : { ok: false, message: messageOf(await readJson(response), "The document could not be deleted.") };
  } catch {
    return { ok: false, message: "The document could not be deleted. Please try again." };
  }
}
