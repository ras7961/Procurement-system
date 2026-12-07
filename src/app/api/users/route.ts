import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET /api/users — list and search accounts (Administrator, user:manage) */
export function GET(request: Request) { return getContainer().userManagementController.list(request); }
/** POST /api/users — create an account with an existing role (Administrator) */
export function POST(request: Request) { return getContainer().userManagementController.create(request); }
