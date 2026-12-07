import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — dashboard metrics for the signed-in user's own scope (?from=YYYY-MM-DD&to=YYYY-MM-DD&timeZone=Area/City) */
export function GET(request: Request) {
  return getContainer().analyticsController.dashboard(request);
}
