import { AnalysisPage } from "@/presentation/evaluation/EvaluationScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <AnalysisPage tenderId={(await params).id} />; }
