import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the computed ranking (decision support only) */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.getResults(request, id));
}
