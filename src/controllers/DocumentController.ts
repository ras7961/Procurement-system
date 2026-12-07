import type { DocumentManagementUseCase } from "@/usecases/document/DocumentManagementUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parseDescriptionPatch, parseListQuery, parseUploadQuery, parseVersionQuery, readLimitedBody } from "./documentRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/** Safe Content-Disposition: an ASCII fallback plus an RFC 5987 UTF-8 name. The stored display name is already normalized; this never trusts it. */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/"/g, "_").slice(0, 150) || "document";
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * controllers.DocumentController (Stage 8). Authentication here; AUTHORIZATION per entity in the use case (DocumentAccessPolicy), from
 * stored records only. No request field can name an owner, status, storage location or permission. State-changing calls also require
 * the application's own origin. Downloads are attachments, never cached, never sniffed, never rendered in the page.
 */
export class DocumentController {
  constructor(
    private readonly documents: DocumentManagementUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
    private readonly maxFileBytes: number,
  ) {}

  upload(request: Request) {
    return this.#run(request, "uploadDocument", true, async (u) => {
      const q = parseUploadQuery(new URL(request.url).searchParams);
      await this.documents.assertMayUpload({ actingUserId: u, entityType: q.entityType, entityId: q.entityId });
      const bytes = await readLimitedBody(request, this.maxFileBytes);
      const doc = await this.documents.upload({ actingUserId: u, ...q, filename: q.filename, declaredMimeType: request.headers.get("content-type"), bytes });
      return successResponse(201, { document: doc }, "Document uploaded.");
    });
  }
  uploadVersion(request: Request, documentId: string) {
    return this.#run(request, "uploadDocumentVersion", true, async (u) => {
      const q = parseVersionQuery(new URL(request.url).searchParams);
      const bytes = await readLimitedBody(request, this.maxFileBytes);
      const doc = await this.documents.uploadNewVersion({ actingUserId: u, documentId, ...q, declaredMimeType: request.headers.get("content-type"), bytes });
      return successResponse(201, { document: doc }, "New document version uploaded.");
    });
  }
  list(request: Request) {
    return this.#run(request, "listDocuments", false, async (u) => successResponse(200, await this.documents.list({ actingUserId: u, ...parseListQuery(new URL(request.url).searchParams) }), "Documents retrieved."));
  }
  get(request: Request, documentId: string) {
    return this.#run(request, "getDocument", false, async (u) => successResponse(200, await this.documents.get({ actingUserId: u, documentId }), "Document retrieved."));
  }
  updateDescription(request: Request, documentId: string) {
    return this.#run(request, "updateDocument", true, async (u) => {
      const body = parseDescriptionPatch(await readJsonObject(request));
      return successResponse(200, { document: await this.documents.updateDescription({ actingUserId: u, documentId, description: body.description }) }, "Document updated.");
    });
  }
  delete(request: Request, documentId: string) {
    return this.#run(request, "deleteDocument", true, async (u) => successResponse(200, await this.documents.delete({ actingUserId: u, documentId }), "Document deleted."));
  }
  download(request: Request, documentId: string) {
    return this.#run(request, "downloadDocument", false, async (u) => {
      const file = await this.documents.download({ actingUserId: u, documentId });
      return new Response(file.bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          "Content-Type": file.mimeType,
          "Content-Length": String(file.sizeBytes),
          "Content-Disposition": contentDisposition(file.filename),
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
          Vary: "Cookie",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    });
  }

  async #run(request: Request, name: string, stateChanging: boolean, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      if (stateChanging) assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAuthenticated(request);
      return await run(caller.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
