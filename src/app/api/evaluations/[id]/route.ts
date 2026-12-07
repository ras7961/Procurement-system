import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET one evaluation; PATCH — the evaluating committee member records scores, compliance and comments */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.getEvaluation(request, id));
}

export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.submitScores(request, id));
}
