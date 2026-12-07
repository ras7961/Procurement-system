import { Loading, Empty } from "@/presentation/shell/ui";
import { ACCEPT_ATTRIBUTE, categoriesFor, categoryLabel, downloadHref, ENTITY_LABELS, formatSize, type DocumentsScreen } from "./documentView";
import type { DocumentEntityType } from "@/entities/ProcurementDocument";

export interface DocumentPanelViewProps {
  entityType: DocumentEntityType;
  entityId: string;
  /** True when the panel sits inside another page (a tender, bid or contract screen): no page-level heading or margins. */
  embedded?: boolean;
  /** View and download only: no upload form, new version or delete (for example a completed milestone, or a supplier after submitting). */
  readOnly?: boolean;
  screen: DocumentsScreen;
  category: string;
  description: string;
  uploading: boolean;
  progress: number;
  message: { kind: "error" | "success"; text: string } | null;
  onRetry: () => void;
  onCategory: (value: string) => void;
  onDescription: (value: string) => void;
  onFile: (file: File | null) => void;
  onUpload: () => void;
  onDelete: (documentId: string) => void;
  onReplace: (documentId: string, file: File | null) => void;
}

/** The document panel as a pure function of its state. Buttons are shown to everyone who can SEE the list; the server decides what is allowed. */
export function DocumentPanelView(p: DocumentPanelViewProps) {
  return (
    <section aria-label="Documents" style={p.embedded ? { margin: "0.5rem 0" } : { maxWidth: 800, margin: "2rem auto", padding: "0 1rem" }}>
      {p.embedded ? <h2>{ENTITY_LABELS[p.entityType]} documents</h2> : <h1>{ENTITY_LABELS[p.entityType]} documents</h1>}
      {p.screen.kind === "loading" && <Loading>Loading documents…</Loading>}
      {p.screen.kind === "signedOut" && <p>Please sign in to see documents.</p>}
      {p.screen.kind === "unavailable" && <p role="alert">These documents are not available to you.</p>}
      {p.screen.kind === "error" && <p role="alert">{p.screen.message} <button type="button" onClick={p.onRetry}>Retry</button></p>}
      {p.screen.kind !== "loading" && p.screen.kind !== "signedOut" && p.screen.kind !== "unavailable" && (
        <>
          {!p.readOnly && <form onSubmit={(e) => { e.preventDefault(); p.onUpload(); }} style={{ display: "grid", gap: "0.5rem", marginBottom: "1.5rem" }}>
            <label>Category{" "}
              <select value={p.category} onChange={(e) => p.onCategory(e.target.value)}>
                {categoriesFor(p.entityType).map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
              </select>
            </label>
            <label>File{" "}<input type="file" accept={ACCEPT_ATTRIBUTE} onChange={(e) => p.onFile(e.target.files?.[0] ?? null)} /></label>
            <label>Description (optional){" "}<input type="text" maxLength={500} value={p.description} onChange={(e) => p.onDescription(e.target.value)} /></label>
            <small>Allowed: PDF, DOCX, XLSX, CSV, JPG, PNG. The server checks the file itself, not just its name.</small>
            <div><button type="submit" disabled={p.uploading}>{p.uploading ? "Uploading…" : "Upload"}</button>{" "}
              {p.uploading && <progress max={1} value={p.progress} aria-label="Upload progress" />}</div>
          </form>}
          {p.message !== null && <p role={p.message.kind === "error" ? "alert" : "status"}>{p.message.text}</p>}
          {p.screen.kind === "empty" && <Empty>No documents yet.</Empty>}
          {p.screen.kind === "list" && (
            <ul style={{ listStyle: "none", padding: 0 }}>
              {p.screen.items.map((d) => (
                <li key={d.documentId} style={{ padding: "0.75rem 0", borderBottom: "1px solid #ddd" }}>
                  <div><strong>{d.originalFilename}</strong> <small>v{d.version}{d.versionCount > 1 ? ` of ${d.versionCount}` : ""}</small></div>
                  <small>{categoryLabel(d.category)} · {formatSize(d.sizeBytes)} · {new Date(d.uploadedAt).toLocaleString()}</small>
                  {d.description !== null && <div>{d.description}</div>}
                  <div>
                    <a href={downloadHref(d.documentId)}>Download</a>{" "}
                    {!p.readOnly && <><label>New version <input type="file" accept={ACCEPT_ATTRIBUTE} disabled={p.uploading} onChange={(e) => p.onReplace(d.documentId, e.target.files?.[0] ?? null)} /></label>{" "}
                    <button type="button" onClick={() => p.onDelete(d.documentId)}>Delete</button></>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
