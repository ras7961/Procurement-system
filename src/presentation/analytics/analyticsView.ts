/**
 * Pure helpers and types for the dashboard and report screens (Stage 9). Nothing here touches the network or the DOM, so it is tested directly.
 * The types describe only what the API sends; the browser never sends a user, role or scope: the server derives those from the session.
 */
export interface Labelled { label: string; count: number }
export interface SeriesPoint { bucket: string; count: number }
export interface DashboardCard { key: string; label: string; value: number; basis: "period" | "current" }
export interface DashboardData {
  generatedAt: string;
  period: { from: string | null; to: string | null; timeZone: string; granularity: string };
  viewer: { role: string; scope: string };
  sections: string[];
  cards: DashboardCard[];
  tenders?: { status: Labelled[]; activity: SeriesPoint[] };
  bids?: { total: number; status: Labelled[]; compliance: Labelled[]; trend: SeriesPoint[]; sealedTenders: number; byTender?: { title: string; received: number; withdrawn: number }[] };
  awards?: { status: Labelled[] };
  contracts?: { status: Labelled[]; endingSoon: { contractReference: string; contractTitle: string; endDate: string }[] };
  milestones?: { status: Labelled[]; overdue: number; upcoming: number };
  suppliers?: { registered: number; verification: Labelled[]; activity: { companyName: string; bids: number; contracts: number }[] };
  performance?: { companyName: string; completedEvaluations: number; averageOverallScore: number | null }[];
  definitions: { key: string; text: string }[];
  notes: string[];
}
export type Cell = string | number | boolean | null;
export interface ReportData {
  reportId: string; title: string; description: string; generatedAt: string;
  period: { from: string | null; to: string | null; timeZone: string; granularity: string; meaning: string };
  viewer: { role: string; scope: string };
  summary: { label: string; value: Cell }[];
  columns: { key: string; header: string }[];
  rows: Record<string, Cell>[];
  truncated: boolean; rowLimit: number; notes: string[];
}
export interface ReportListItem { reportId: string; title: string; description: string; periodMeaning: string }

export type Screen<T> = { kind: "loading" } | { kind: "ready"; data: T } | { kind: "error"; message: string } | { kind: "signed-out" } | { kind: "forbidden" };

export function screenFromResponse<T>(status: number, body: unknown, pick: (data: unknown) => T | null): Screen<T> {
  if (status === 401) return { kind: "signed-out" };
  if (status === 403) return { kind: "forbidden" };
  const b = body as { success?: boolean; data?: unknown; error?: { message?: unknown } } | null;
  if (status === 200 && b?.success === true) {
    const data = pick(b.data);
    if (data !== null) return { kind: "ready", data };
  }
  const message = typeof b?.error?.message === "string" && b.error.message !== "" ? b.error.message : "The data could not be loaded. Please try again.";
  return { kind: "error", message: status >= 500 || status === 0 ? "The data could not be loaded. Please try again." : message };
}

export interface PeriodChoice { from: string; to: string }
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // the browser's own calendar day
export type PresetId = "30d" | "90d" | "year" | "all";
export const PRESETS: { id: PresetId; label: string }[] = [{ id: "30d", label: "Last 30 days" }, { id: "90d", label: "Last 90 days" }, { id: "year", label: "This year" }, { id: "all", label: "All time" }];
export function presetPeriod(id: PresetId, today: Date = new Date()): PeriodChoice {
  const to = ymd(today);
  if (id === "all") return { from: "", to: "" };
  if (id === "year") return { from: `${today.getFullYear()}-01-01`, to };
  const back = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (id === "30d" ? 29 : 89));
  return { from: ymd(back), to };
}
export const DEFAULT_PRESET: PresetId = "90d";

/** Checks the two dates before asking the server (the server checks again). Returns a message or null. */
export function periodProblem(p: PeriodChoice): string | null {
  const ok = (v: string) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!ok(p.from) || !ok(p.to)) return "Enter dates as year-month-day.";
  if (p.from !== "" && p.to !== "" && p.from > p.to) return "The start date must not be after the end date.";
  return null;
}
export function periodQuery(p: PeriodChoice, timeZone: string): string {
  const q = new URLSearchParams();
  if (p.from !== "") q.set("from", p.from);
  if (p.to !== "") q.set("to", p.to);
  q.set("timeZone", timeZone);
  return q.toString();
}
export const browserTimeZone = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
export const exportHref = (reportId: string, p: PeriodChoice, timeZone: string) => `/api/reports/${encodeURIComponent(reportId)}/export?${periodQuery(p, timeZone)}`;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** Display text of one report cell. Dates show as the local calendar day. */
export function formatCell(value: Cell): string {
  if (value === null) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (ISO.test(value)) { const d = new Date(value); return Number.isNaN(d.getTime()) ? value : ymd(d); }
  return value;
}
export const shortDate = (iso: string) => formatCell(iso);

/** Bar widths in percent of the largest value (0 when everything is 0). */
export function barWidths(values: number[]): number[] {
  const max = Math.max(0, ...values);
  return values.map((v) => (max === 0 ? 0 : Math.max(v > 0 ? 2 : 0, Math.round((v / max) * 100))));
}
export const total = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0);
