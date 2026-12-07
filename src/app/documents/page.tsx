import { DocumentPanel } from "@/presentation/documents/DocumentPanel";
import { isEntityType } from "@/presentation/documents/documentView";

export const dynamic = "force-dynamic";

/** /documents?entityType=tender&entityId=... — the entity is named in the URL only to choose WHICH list to ask for; the server decides access. */
export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const entityType = params.entityType;
  const entityId = params.entityId;
  if (!isEntityType(entityType) || typeof entityId !== "string" || !/^\S{1,100}$/.test(entityId)) {
    return <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1rem" }}><p role="alert">Choose a record to see its documents.</p></main>;
  }
  return <DocumentPanel entityType={entityType} entityId={entityId} />;
}
