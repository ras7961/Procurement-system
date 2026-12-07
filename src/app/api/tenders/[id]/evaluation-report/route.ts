import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — the committee submits its report and recommendation; GET — read it. Nothing here approves or awards. */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.submitReport(request, id));
}

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().evaluationController.getReport(request, id));
}
