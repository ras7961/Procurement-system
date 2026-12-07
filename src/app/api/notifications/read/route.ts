import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — mark several (or all) of the signed-in user's notifications as read */
export function POST(request: Request) {
  return getContainer().notificationController.markManyRead(request);
}
