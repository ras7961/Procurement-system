import { periodQuery, screenFromResponse, type DashboardData, type PeriodChoice, type ReportData, type ReportListItem, type Screen } from "./analyticsView";

/** Thin browser client over the read-only dashboard/report API. The session cookie identifies the user; nothing here names a user, role or scope. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
async function readJson(response: Response): Promise<unknown> { try { return await response.json(); } catch { return null; } }

async function get<T>(url: string, pick: (data: unknown) => T | null, fetcher: FetchLike): Promise<Screen<T>> {
  try {
    const response = await fetcher(url, { credentials: "same-origin" });
    return screenFromResponse(response.status, await readJson(response), pick);
  } catch {
    return { kind: "error", message: "The data could not be loaded. Please try again." };
  }
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export const loadDashboard = (period: PeriodChoice, timeZone: string, fetcher: FetchLike = fetch) =>
  get<DashboardData>(`/api/dashboard?${periodQuery(period, timeZone)}`, (d) => (isObject(d) && Array.isArray(d.cards) ? (d as unknown as DashboardData) : null), fetcher);
export const loadReportList = (fetcher: FetchLike = fetch) =>
  get<ReportListItem[]>("/api/reports", (d) => (isObject(d) && Array.isArray(d.reports) ? (d.reports as ReportListItem[]) : null), fetcher);
export const loadReport = (reportId: string, period: PeriodChoice, timeZone: string, fetcher: FetchLike = fetch) =>
  get<ReportData>(`/api/reports/${encodeURIComponent(reportId)}?${periodQuery(period, timeZone)}`, (d) => (isObject(d) && Array.isArray(d.rows) ? (d as unknown as ReportData) : null), fetcher);
