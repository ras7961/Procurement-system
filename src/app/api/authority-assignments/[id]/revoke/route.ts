import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST only: revoke an award approval authority (only users allowed by the institution's authority policy; closed until configured). */
export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return context.params.then(({ id }) => getContainer().awardAuthorityController.revokeAuthority(request, id));
}
