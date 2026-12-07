import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — one report as JSON (?from, ?to, ?timeZone) */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().analyticsController.report(request, id));
}
