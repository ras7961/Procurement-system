import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — administrator-only aggregates of assistant feedback (counts only; no user, question or answer). */
export function GET(request: Request) { return getContainer().assistantController.feedbackSummary(request); }
