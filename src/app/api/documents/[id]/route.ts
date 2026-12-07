import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** GET — metadata and version history */
export function GET(request: Request, context: Ctx) {
  return context.params.then(({ id }) => getContainer().documentController.get(request, id));
}
/** PATCH — change the description */
export function PATCH(request: Request, context: Ctx) {
  return context.params.then(({ id }) => getContainer().documentController.updateDescription(request, id));
}
/** DELETE — soft-delete (the whole document series) where the entity state allows it */
export function DELETE(request: Request, context: Ctx) {
  return context.params.then(({ id }) => getContainer().documentController.delete(request, id));
}
