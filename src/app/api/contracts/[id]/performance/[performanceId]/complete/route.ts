import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function POST(request: Request, context: { params: Promise<{ id: string; performanceId: string }> }) {
  return context.params.then(({ id, performanceId }) => getContainer().contractController.completePerformance(request, id, performanceId));
}
