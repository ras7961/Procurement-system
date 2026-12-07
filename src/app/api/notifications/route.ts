import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the signed-in user's own notifications (paginated) */
export function GET(request: Request) {
  return getContainer().notificationController.list(request);
}
