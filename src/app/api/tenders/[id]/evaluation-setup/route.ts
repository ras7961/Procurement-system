import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** PUT — set the evaluation methodology before bids exist; GET — read it */
export function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.setMethodology(request, id));
}

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.getMethodology(request, id));
}
