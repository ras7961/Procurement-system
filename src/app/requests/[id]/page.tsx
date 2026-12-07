import { RequestDetailPage } from "@/presentation/requests/RequestScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <RequestDetailPage requestId={(await params).id} />; }
