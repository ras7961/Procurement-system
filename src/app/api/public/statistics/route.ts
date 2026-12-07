import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function GET() { return getContainer().publicPortalController.statistics(); }
