import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** PATCH — Administrator corrects a user's name or e-mail */
export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().userManagementController.updateProfile(request, id));
}
