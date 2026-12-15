import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — rate one of the signed-in user's own saved answers (helpful / not helpful). */
export function POST(request: Request) { return getContainer().assistantController.feedback(request); }
