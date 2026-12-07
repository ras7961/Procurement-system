import { EvaluationPage } from "@/presentation/evaluation/EvaluationScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <EvaluationPage tenderId={(await params).id} />; }
