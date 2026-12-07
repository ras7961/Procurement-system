import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the reevaluations and report versions of a tender (Administrator, owning Broker, counted committee members). */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.listReevaluations(request, id));
}
