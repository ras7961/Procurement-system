import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the signed-in Evaluation Committee member's own active assignments (read-only) */
export function GET(request: Request) {
  return getContainer().committeeAssignmentController.listMine(request);
}
