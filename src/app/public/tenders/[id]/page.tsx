import { PublicTenderPage } from "@/presentation/publicportal/PublicScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <PublicTenderPage tenderId={(await params).id} />; }
