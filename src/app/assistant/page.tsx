import { AssistantPage } from "@/presentation/assistant/AssistantPage";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ tenderId?: string; bidId?: string }> }) {
  const q = await searchParams;
  const ok = (v?: string) => (typeof v === "string" && /^\S{1,100}$/.test(v) ? v : undefined);
  return <AssistantPage tenderId={ok(q.tenderId)} bidId={ok(q.bidId)} />;
}
