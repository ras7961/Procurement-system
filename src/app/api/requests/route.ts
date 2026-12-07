import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function POST(request: Request) { return getContainer().procurementRequestController.createRequest(request); }
export function GET(request: Request) { return getContainer().procurementRequestController.listRequests(request); }
