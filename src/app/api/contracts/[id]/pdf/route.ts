import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET /api/contracts/[id]/pdf — download the contract as a PDF */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().contractController.downloadContractPdf(request, id));
}
