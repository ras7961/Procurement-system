import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — upload a new version of a document (raw body) */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().documentController.uploadVersion(request, id));
}
