import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.getCollectiveSummary(request, id));
}
