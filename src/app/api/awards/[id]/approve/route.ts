import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST only: a human award decision (approve). Authority is checked per tender in the use case. */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().awardController.approve(request, id));
}
