import { Dashboard } from "@/presentation/analytics/Dashboard";

export const dynamic = "force-dynamic";

/** /dashboard — summary metrics and charts for the signed-in user's own scope (the server decides what is included). */
export default function DashboardPage() {
  return <Dashboard />;
}
