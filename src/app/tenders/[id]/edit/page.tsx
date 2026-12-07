import { TenderFormPage } from "@/presentation/tenders/TenderScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <TenderFormPage tenderId={(await params).id} />; }
