import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().contractController.createPerformance(request, id));
}

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().contractController.listPerformance(request, id));
}
