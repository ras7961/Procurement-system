import { getContainer } from "@/infrastructure/container";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return getContainer().contractController.createContract(request);
}

export function GET(request: Request) {
  return getContainer().contractController.listContracts(request);
}
