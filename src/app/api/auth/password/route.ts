import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** POST — the signed-in user changes their own password */
export function POST(request: Request) {
  return getContainer().authenticationController.changePassword(request);
}
