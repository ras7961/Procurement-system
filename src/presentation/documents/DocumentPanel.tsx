"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentEntityType } from "@/entities/ProcurementDocument";
import { deleteDocument, loadDocuments, uploadDocument } from "./documentsClient";
import { DocumentPanelView } from "./DocumentPanelView";
import { categoriesFor, type DocumentsScreen } from "./documentView";

/** Documents of one entity: list, upload (with progress), new version, download, delete; loading / empty / error / unavailable states. */
export function DocumentPanel({ entityType, entityId, embedded, readOnly }: { entityType: DocumentEntityType; entityId: string; embedded?: boolean; readOnly?: boolean }) {
  const [screen, setScreen] = useState<DocumentsScreen>({ kind: "loading" });
  const [category, setCategory] = useState<string>(categoriesFor(entityType)[0]!);
  const [description, setDescription] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const file = useRef<File | null>(null);

  const reload = useCallback(() => { setScreen({ kind: "loading" }); void loadDocuments(entityType, entityId).then(setScreen); }, [entityType, entityId]);
  useEffect(() => {
    let active = true;
    void loadDocuments(entityType, entityId).then((next) => { if (active) setScreen(next); });
    return () => { active = false; };
  }, [entityType, entityId]);

  async function send(chosen: File | null, replaceDocumentId?: string) {
    if (chosen === null) { setMessage({ kind: "error", text: "Choose a file first." }); return; }
    setUploading(true); setProgress(0); setMessage(null);
    const result = await uploadDocument({ entityType, entityId, category, file: chosen, description, replaceDocumentId }, setProgress);
    setUploading(false);
    if (result.ok) { setMessage({ kind: "success", text: "Document uploaded." }); setDescription(""); file.current = null; reload(); }
    else setMessage({ kind: "error", text: result.message });
  }
  async function remove(documentId: string) {
    setMessage(null);
    const result = await deleteDocument(documentId);
    if (result.ok) reload(); else setMessage({ kind: "error", text: result.message });
  }

  return (
    <DocumentPanelView
      entityType={entityType} entityId={entityId} embedded={embedded} readOnly={readOnly} screen={screen} category={category} description={description} uploading={uploading} progress={progress} message={message}
      onRetry={reload} onCategory={setCategory} onDescription={setDescription} onFile={(f) => { file.current = f; }}
      onUpload={() => void send(file.current)} onDelete={(id) => void remove(id)} onReplace={(id, f) => void send(f, id)}
    />
  );
}
