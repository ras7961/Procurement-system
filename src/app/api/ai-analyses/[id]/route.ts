import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — one AI analysis */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().aiAnalysisController.getAnalysis(request, id));
}
