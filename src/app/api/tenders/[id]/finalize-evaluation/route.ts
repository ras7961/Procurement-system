import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — admin finalizes evaluation (all committee evaluations submitted) and moves tender to approval stage. */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.finalizeEvaluation(request, id));
}