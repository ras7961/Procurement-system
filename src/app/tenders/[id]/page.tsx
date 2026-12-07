import { TenderDetailPage } from "@/presentation/tenders/TenderScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <TenderDetailPage tenderId={(await params).id} />; }
