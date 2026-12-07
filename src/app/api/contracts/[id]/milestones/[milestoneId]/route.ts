import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ id: string; milestoneId: string }> }) {
  return context.params.then(({ id, milestoneId }) => getContainer().contractController.getMilestone(request, id, milestoneId));
}

export function PATCH(request: Request, context: { params: Promise<{ id: string; milestoneId: string }> }) {
  return context.params.then(({ id, milestoneId }) => getContainer().contractController.updateMilestone(request, id, milestoneId));
}
