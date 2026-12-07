import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — request an AI analysis (decision support only) */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().aiAnalysisController.requestAnalysis(request, id));
}

/** GET — list the tender's AI analyses */
export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().aiAnalysisController.listTenderAnalyses(request, id));
}
