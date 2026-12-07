import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ tenderId: string }> }) { return context.params.then(({ tenderId }) => getContainer().insightsController.priceInsights(request, tenderId)); }
