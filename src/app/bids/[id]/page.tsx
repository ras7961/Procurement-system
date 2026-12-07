import { BidDetailPage } from "@/presentation/bids/BidScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <BidDetailPage bidId={(await params).id} />; }
