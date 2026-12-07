import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — one award approval authority */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().awardAuthorityController.get(request, id));
}
