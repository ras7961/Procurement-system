import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — what is awaiting the signed-in user's action (read-only). */
export function GET(request: Request) {
  return getContainer().workInboxController.getWork(request);
}
