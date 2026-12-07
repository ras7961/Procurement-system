import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — one award, if the caller may see its tender */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().awardController.get(request, id));
}
