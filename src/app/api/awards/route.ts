import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — list the awards the caller may see (read-only; there is no create/approve endpoint) */
export function GET(request: Request) {
  return getContainer().awardController.list(request);
}
