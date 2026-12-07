import { BidSubmitPage } from "@/presentation/bids/BidScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <BidSubmitPage tenderId={(await params).id} />; }
