import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — the signed-in user's own saved assistant turns (newest first). */
export function GET(request: Request) { return getContainer().assistantController.history(request); }

/** DELETE — the signed-in user clears their own saved assistant turns. */
export function DELETE(request: Request) { return getContainer().assistantController.clearHistory(request); }
