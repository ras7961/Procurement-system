import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — Administrator creates a one-time temporary password for a user */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().userManagementController.resetPassword(request, id));
}
