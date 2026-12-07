import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — mark one of the signed-in user's notifications as read */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().notificationController.markRead(request, id));
}
