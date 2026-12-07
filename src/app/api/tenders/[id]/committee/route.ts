import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — the Administrator assigns a committee member; GET — the assignment records (Administrator or the tender's Broker) */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().committeeAssignmentController.assignMember(request, id));
}

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().committeeAssignmentController.listMembers(request, id));
}
