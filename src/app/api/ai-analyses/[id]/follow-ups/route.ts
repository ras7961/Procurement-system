import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — ask one follow-up question about a completed AI analysis (decision support only) */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().aiAnalysisController.askFollowUp(request, id));
}
