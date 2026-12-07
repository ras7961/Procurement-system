import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET — list award approval authorities. POST — assign one (only users allowed by the institution's authority policy; closed until configured). */
export function GET(request: Request) {
  return getContainer().awardAuthorityController.list(request);
}

export function POST(request: Request) {
  return getContainer().awardAuthorityController.assignAuthority(request);
}
