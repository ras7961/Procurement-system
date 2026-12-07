import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — list the documents of one entity the caller may see */
export function GET(request: Request) {
  return getContainer().documentController.list(request);
}
/** POST — upload a document (raw body; metadata in the query string) */
export function POST(request: Request) {
  return getContainer().documentController.upload(request);
}
