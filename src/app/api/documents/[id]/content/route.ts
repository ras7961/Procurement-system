import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — download (authorized on every request; attachment; never cached) */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().documentController.download(request, id));
}
