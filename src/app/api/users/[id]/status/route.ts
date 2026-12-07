import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** PATCH /api/users/[id]/status — approve, activate, deactivate or suspend (Administrator) */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) { return getContainer().userManagementController.changeStatus(request, (await context.params).id); }
