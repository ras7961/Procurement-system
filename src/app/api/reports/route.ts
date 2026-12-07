import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the reports the signed-in user may run */
export function GET(request: Request) {
  return getContainer().analyticsController.listReports(request);
}
