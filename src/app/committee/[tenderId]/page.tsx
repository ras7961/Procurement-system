import { AssignmentWorkspacePage } from "@/presentation/committee/CommitteeScreens";

export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ tenderId: string }> }) { return <AssignmentWorkspacePage tenderId={(await params).tenderId} />; }
