import { BidListPage } from "@/presentation/bids/BidScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <BidListPage tenderId={(await params).id} />; }
