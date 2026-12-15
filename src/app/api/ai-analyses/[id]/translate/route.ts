import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — English → Amharic translation of a stored analysis (not stored). */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().aiAnalysisController.translateAnalysis(request, id));
}
