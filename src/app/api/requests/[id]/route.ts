import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export function GET(request: Request, context: Ctx) { return context.params.then(({ id }) => getContainer().procurementRequestController.getRequest(request, id)); }
export function PATCH(request: Request, context: Ctx) { return context.params.then(({ id }) => getContainer().procurementRequestController.updateRequest(request, id)); }
