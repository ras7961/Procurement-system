import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function POST(request: Request) { return getContainer().assistantController.ask(request); }
