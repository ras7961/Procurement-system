import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ id: string; performanceId: string }> }) {
  return context.params.then(({ id, performanceId }) => getContainer().contractController.getPerformance(request, id, performanceId));
}

export function PATCH(request: Request, context: { params: Promise<{ id: string; performanceId: string }> }) {
  return context.params.then(({ id, performanceId }) => getContainer().contractController.updatePerformance(request, id, performanceId));
}
