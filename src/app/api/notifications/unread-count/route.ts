import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — how many unread notifications the signed-in user has */
export function GET(request: Request) {
  return getContainer().notificationController.unreadCount(request);
}
