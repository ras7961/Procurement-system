import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST only: a committee member starts the reevaluation of an award that was returned for reevaluation. Awards, approves and rejects nothing. */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.initiateReevaluation(request, id));
}
