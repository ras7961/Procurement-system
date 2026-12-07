import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the committee's discussion log (counted members only) */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.listDeliberations(request, id));
}

/** POST — add one entry (append-only) */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.recordDeliberation(request, id));
}
