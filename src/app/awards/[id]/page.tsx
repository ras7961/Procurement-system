import { AwardDetailPage } from "@/presentation/awards/AwardScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <AwardDetailPage awardId={(await params).id} />; }
