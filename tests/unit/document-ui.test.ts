import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocumentPanelView, type DocumentPanelViewProps } from "@/presentation/documents/DocumentPanelView";
import { deleteDocument, loadDocuments, uploadDocument, type Uploader } from "@/presentation/documents/documentsClient";
import { categoriesFor, categoryLabel, downloadHref, formatSize, isEntityType, screenFromResponse, type DocumentsScreen } from "@/presentation/documents/documentView";

// No DOM tooling exists in this project (and none was added): views are pure components rendered to static markup, the client runs against a fake fetch/uploader.
const noop = () => undefined;
const base: DocumentPanelViewProps = { entityType: "tender", entityId: "t1", screen: { kind: "empty" }, category: "specification", description: "", uploading: false, progress: 0, message: null, onRetry: noop, onCategory: noop, onDescription: noop, onFile: noop, onUpload: noop, onDelete: noop, onReplace: noop };
const html = (over: Partial<DocumentPanelViewProps>) => renderToStaticMarkup(createElement(DocumentPanelView, { ...base, ...over }));
const item = { documentId: "d1", version: 2, versionCount: 2, isCurrent: true, category: "terms_and_conditions", originalFilename: "<b>Spec</b>.pdf", mimeType: "application/pdf", sizeBytes: 2048, description: "Final <script>x</script>", uploadedByMe: true, uploadedAt: "2030-01-10T09:00:00.000Z" };

describe("views", () => {
  it("loading shows a status and no upload form", () => {
    const out = html({ screen: { kind: "loading" } });
    expect(out).toContain("Loading documents");
    expect(out).not.toContain("<form");
  });
  it("signed out and unavailable states show NO form and NO list (a restricted entity is not hinted at)", () => {
    for (const screen of [{ kind: "signedOut" }, { kind: "unavailable" }] as DocumentsScreen[]) {
      const out = html({ screen });
      expect(out).not.toContain("<form");
      expect(out).not.toContain("<ul");
    }
    expect(html({ screen: { kind: "unavailable" } })).toContain("not available to you");
  });
  it("error offers retry; empty says so and still offers upload", () => {
    expect(html({ screen: { kind: "error", message: "Documents could not be loaded. Please try again." } })).toContain("Retry");
    const empty = html({ screen: { kind: "empty" } });
    expect(empty).toContain("No documents yet.");
    expect(empty).toContain("<form");
  });
  it("the form restricts file types, lists only the categories of this entity type, and shows allowed formats", () => {
    const out = html({});
    expect(out).toContain('accept=".pdf,.docx,.xlsx,.csv,.jpg,.jpeg,.png"');
    for (const c of categoriesFor("tender")) expect(out).toContain(categoryLabel(c));
    expect(out).not.toContain("Financial proposal");
    expect(out).toContain('maxLength="500"');
  });
  it("a list shows file name, category, version, size, date, download link, new-version and delete controls, and escapes markup in names and descriptions", () => {
    const out = html({ screen: { kind: "list", items: [item] } });
    expect(out).toContain("v2 of 2");
    expect(out).toContain("Terms and conditions");
    expect(out).toContain("2.0 KB");
    expect(out).toContain('href="/api/documents/d1/content"');
    expect(out).toContain("Delete");
    expect(out).toContain("New version");
    expect(out).not.toContain("<b>Spec</b>");
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;b&gt;Spec&lt;/b&gt;.pdf");
  });
  it("uploading shows progress and disables the button; messages use the right role", () => {
    const out = html({ uploading: true, progress: 0.5, message: { kind: "error", text: "The file is empty." } });
    expect(out).toContain("<progress");
    expect(out).toContain("disabled");
    expect(out).toContain('role="alert"');
    expect(html({ message: { kind: "success", text: "Document uploaded." } })).toContain('role="status"');
  });
  it("never renders a storage key or path (the item type has none) and links only to the authorized download route", () => {
    const out = html({ screen: { kind: "list", items: [item] } });
    expect(out).not.toMatch(/storage|\/tmp|\.\.\//);
    expect([...out.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(["/api/documents/d1/content"]);
  });
});

describe("pure helpers", () => {
  it("formats sizes and recognizes entity types", () => {
    expect([formatSize(0), formatSize(1023), formatSize(1536), formatSize(5 * 1024 * 1024), formatSize(-1)]).toEqual(["0 B", "1023 B", "1.5 KB", "5.0 MB", ""]);
    expect(isEntityType("bid")).toBe(true);
    for (const bad of ["Bid", "invoice", "", null, 3, undefined]) expect(isEntityType(bad)).toBe(false);
    expect(downloadHref("a/b c")).toBe("/api/documents/a%2Fb%20c/content");
  });
  it("maps responses to screens (401 signed out; 403 and 404 look the same; bad payload is an error)", () => {
    expect(screenFromResponse(401, null)).toEqual({ kind: "signedOut" });
    expect(screenFromResponse(403, null)).toEqual({ kind: "unavailable" });
    expect(screenFromResponse(404, null)).toEqual({ kind: "unavailable" });
    expect(screenFromResponse(500, null).kind).toBe("error");
    expect(screenFromResponse(200, { data: {} }).kind).toBe("error");
    expect(screenFromResponse(200, { success: true, data: { documents: [] } })).toEqual({ kind: "empty" });
    const s = screenFromResponse(200, { success: true, data: { documents: [item, { junk: true }] } });
    expect(s.kind === "list" && s.items.length).toBe(1);
  });
});

describe("client", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const file = (name = "spec.pdf", type = "application/pdf") => new File([new Uint8Array([37, 80, 68, 70, 45])], name, { type });

  it("loads documents for one entity with the cookie and nothing else", async () => {
    const seen: Array<[string, RequestInit | undefined]> = [];
    const screen = await loadDocuments("tender", "t 1", async (url, init) => { seen.push([url, init]); return json(200, { success: true, data: { documents: [item] } }); });
    expect(screen.kind).toBe("list");
    expect(seen[0]![0]).toBe("/api/documents?entityType=tender&entityId=t+1");
    expect(seen[0]![1]).toEqual({ credentials: "same-origin" });
  });
  it("a network failure is a friendly error, not an exception", async () => {
    expect((await loadDocuments("tender", "t", async () => { throw new Error("offline"); })).kind).toBe("error");
  });
  it("uploads the raw file with metadata in the query only (no owner/status/storage fields) and reports progress", async () => {
    let request: Parameters<Uploader>[0] | null = null;
    const progress: number[] = [];
    const result = await uploadDocument({ entityType: "bid", entityId: "b1", category: "technical_proposal", file: file(), description: " tech " }, (f) => progress.push(f), async (r) => { request = r; r.onProgress(0.5); r.onProgress(1); return { status: 201, body: {} }; });
    expect(result).toEqual({ ok: true });
    expect(progress).toEqual([0.5, 1]);
    const url = new URL(request!.url, "https://x.example");
    expect(url.pathname).toBe("/api/documents");
    expect([...url.searchParams.keys()].sort()).toEqual(["category", "description", "entityId", "entityType", "filename"]);
    expect(url.searchParams.get("description")).toBe("tech");
    expect(request!.contentType).toBe("application/pdf");
  });
  it("a new version goes to the version route and carries only filename (and description)", async () => {
    let url = "";
    await uploadDocument({ entityType: "tender", entityId: "t", category: "specification", file: file("v2.pdf"), description: "", replaceDocumentId: "d 1" }, undefined, async (r) => { url = r.url; return { status: 201, body: {} }; });
    expect(url).toBe("/api/documents/d%201/versions?filename=v2.pdf");
  });
  it("shows the server's safe message on refusal, and fixed text for network/auth failures", async () => {
    const refuse = (status: number, body: unknown): Uploader => async () => ({ status, body });
    const f = file();
    const input = { entityType: "tender", entityId: "t", category: "specification", file: f, description: "" };
    expect(await uploadDocument(input, undefined, refuse(413, { error: { message: "The file is larger than the allowed 10 MB." } }))).toEqual({ ok: false, message: "The file is larger than the allowed 10 MB." });
    expect(await uploadDocument(input, undefined, refuse(422, null))).toEqual({ ok: false, message: "The upload was refused." });
    expect((await uploadDocument(input, undefined, refuse(0, null))) as { message: string }).toMatchObject({ ok: false });
    expect(await uploadDocument(input, undefined, refuse(401, null))).toEqual({ ok: false, message: "Please sign in again." });
  });
  it("delete: success, the server's refusal message, and network failure", async () => {
    expect(await deleteDocument("d1", async () => json(200, { success: true }))).toEqual({ ok: true });
    expect(await deleteDocument("d1", async () => json(409, { error: { message: "Documents cannot be changed here: the contract is Active." } }))).toEqual({ ok: false, message: "Documents cannot be changed here: the contract is Active." });
    expect((await deleteDocument("d1", async () => { throw new Error("x"); })).ok).toBe(false);
  });
});
