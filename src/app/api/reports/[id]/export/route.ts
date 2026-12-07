import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the same report as a CSV download */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().analyticsController.exportReport(request, id));
}
