import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET /api/evaluations?tenderId=... — a tender's evaluations; POST — a committee member creates an evaluation of an eligible bid */
export function GET(request: Request) {
  return getContainer().evaluationController.getTenderEvaluations(request);
}

export function POST(request: Request) {
  return getContainer().evaluationController.createEvaluation(request);
}
