import { ContractDetailPage } from "@/presentation/contracts/ContractScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <ContractDetailPage contractId={(await params).id} />; }
