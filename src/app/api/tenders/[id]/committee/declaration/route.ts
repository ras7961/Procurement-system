import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — the assigned member's own conflict-of-interest declaration */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().committeeAssignmentController.declareConflictOfInterest(request, id));
}
