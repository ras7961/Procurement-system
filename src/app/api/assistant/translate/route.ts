import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — English → Amharic translation of an assistant answer (not stored). */
export function POST(request: Request) { return getContainer().assistantController.translate(request); }
