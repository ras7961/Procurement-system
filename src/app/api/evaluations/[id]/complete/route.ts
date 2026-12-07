import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST /api/evaluations/[id]/complete — the evaluating member completes their evaluation */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.completeEvaluation(request, id));
}
