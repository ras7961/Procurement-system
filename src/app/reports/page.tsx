import { Reports } from "@/presentation/analytics/Reports";

export const dynamic = "force-dynamic";

/** /reports — detailed reports and CSV export for the signed-in user's own scope. */
export default function ReportsPage() {
  return <Reports />;
}
