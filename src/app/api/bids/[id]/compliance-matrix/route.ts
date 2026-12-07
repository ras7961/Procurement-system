import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export function GET(request: Request, context: Ctx) { return context.params.then(({ id }) => getContainer().complianceMatrixController.getMatrix(request, id)); }
export function PUT(request: Request, context: Ctx) { return context.params.then(({ id }) => getContainer().complianceMatrixController.saveReview(request, id)); }
