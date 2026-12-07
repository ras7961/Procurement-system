import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** PATCH — the Administrator sets or clears the member's evaluation deadline */
export function PATCH(request: Request, context: { params: Promise<{ id: string; evaluatorId: string }> }) {
  return context.params.then(({ id, evaluatorId }) => getContainer().committeeAssignmentController.setDeadline(request, id, evaluatorId));
}

/** DELETE — the Administrator removes a committee member (the record is kept, marked Removed) */
export function DELETE(request: Request, context: { params: Promise<{ id: string; evaluatorId: string }> }) {
  return context.params.then(({ id, evaluatorId }) => getContainer().committeeAssignmentController.removeMember(request, id, evaluatorId));
}
