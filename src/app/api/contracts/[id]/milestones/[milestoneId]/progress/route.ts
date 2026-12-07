import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function POST(request: Request, context: { params: Promise<{ id: string; milestoneId: string }> }) {
  return context.params.then(({ id, milestoneId }) => getContainer().contractController.progressMilestone(request, id, milestoneId));
}
