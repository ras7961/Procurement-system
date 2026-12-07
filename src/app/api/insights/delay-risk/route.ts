import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function GET(request: Request) { return getContainer().insightsController.delayRisks(request); }
