import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET /api/roles — read-only list of roles and permissions (Administrator, role:manage) */
export function GET(request: Request) { return getContainer().userManagementController.roles(request); }
