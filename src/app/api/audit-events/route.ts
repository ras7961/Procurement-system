import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

/** GET /api/audit-events — the audit trail, newest first (Administrator, user:manage) */
export function GET(request: Request) { return getContainer().auditController.list(request); }
