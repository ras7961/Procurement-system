import { ContractCreatePage } from "@/presentation/contracts/ContractScreens";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ awardId?: string }> }) { return <ContractCreatePage awardId={(await searchParams).awardId ?? ""} />; }
