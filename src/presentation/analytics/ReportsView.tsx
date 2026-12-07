import { Loading, Empty } from "@/presentation/shell/ui";
import Link from "next/link";
import { PeriodFilter, type PeriodFilterProps } from "./PeriodFilter";
import { td, th } from "./charts";
import { formatCell, type ReportData, type ReportListItem, type Screen } from "./analyticsView";

export interface ReportsViewProps {
  list: Screen<ReportListItem[]>;
  selected: string | null;
  report: Screen<ReportData> | null;
  filter: PeriodFilterProps;
  exportUrl: string | null;
  onSelect: (reportId: string) => void;
  onRetry: () => void;
}

/** Reports: choose a report, see it with its heading, period, timestamp and summary, and export the same data as CSV. */
export function ReportsView(p: ReportsViewProps) {
  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: "0 1rem 3rem" }}>
      <h1 style={{ marginBottom: 4 }}>Reports</h1>
      <p style={{ marginTop: 0, color: "var(--muted)" }}>Detailed, row-level reports. For summary figures see the <Link href="/dashboard">dashboard</Link>.</p>
      {p.list.kind === "loading" && <Loading>Loading reports…</Loading>}
      {p.list.kind === "signed-out" && <p role="alert">Please <Link href="/login?next=/reports">sign in</Link> to see reports.</p>}
      {p.list.kind === "forbidden" && <p role="alert">Your account may not run reports.</p>}
      {p.list.kind === "error" && <p role="alert">{p.list.message} <button type="button" onClick={p.onRetry}>Try again</button></p>}
      {p.list.kind === "ready" && (p.list.data.length === 0 ? <Empty>No reports are available for your role.</Empty> : (
        <>
          <nav aria-label="Available reports"><ul style={{ listStyle: "none", padding: 0, display: "flex", flexWrap: "wrap", gap: 8 }}>
            {p.list.data.map((r) => (
              <li key={r.reportId}><button type="button" onClick={() => p.onSelect(r.reportId)} aria-current={p.selected === r.reportId ? "page" : undefined} title={r.description} style={{ fontWeight: p.selected === r.reportId ? 700 : 400 }}>{r.title}</button></li>
            ))}
          </ul></nav>
          <PeriodFilter {...p.filter} />
          {p.selected === null && <p>Choose a report above.</p>}
          {p.report?.kind === "loading" && <Loading>Loading the report…</Loading>}
          {p.report?.kind === "error" && <p role="alert">{p.report.message}</p>}
          {p.report?.kind === "forbidden" && <p role="alert">You may not run this report.</p>}
          {p.report?.kind === "signed-out" && <p role="alert">Please sign in.</p>}
          {p.report?.kind === "ready" && <Report r={p.report.data} exportUrl={p.exportUrl} />}
        </>
      ))}
    </main>
  );
}

function Report({ r, exportUrl }: { r: ReportData; exportUrl: string | null }) {
  const period = r.period.from === null && r.period.to === null ? "all time" : `${r.period.from ?? "the beginning"} to ${r.period.to}`;
  return (
    <article aria-label={r.title} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 16, background: "var(--surface)" }}>
      <header>
        <h2 style={{ marginTop: 0 }}>{r.title}</h2>
        <p style={{ margin: "0 0 4px" }}>{r.description}</p>
        <p style={{ margin: 0, color: "var(--muted)", fontSize: 14 }}>Reporting period: {period} ({r.period.timeZone}); {r.period.meaning}. Generated {new Date(r.generatedAt).toLocaleString()}. Scope: {r.viewer.scope}.</p>
        {exportUrl !== null && <p><Link href={exportUrl} download>Download CSV</Link></p>}
      </header>
      <section aria-label="Summary">
        <h3 style={{ fontSize: 16 }}>Summary</h3>
        <dl className="facts">{r.summary.map((s) => <div key={s.label}><dt style={{ fontSize: 13, color: "var(--muted)" }}>{s.label}</dt><dd style={{ margin: 0, fontWeight: 700, fontSize: 20 }}>{formatCell(s.value)}</dd></div>)}</dl>
      </section>
      {r.notes.map((n) => <p key={n} role="note" style={{ color: "var(--muted)" }}>{n}</p>)}
      <section aria-label="Details">
        <h3 style={{ fontSize: 16 }}>Details</h3>
        {r.rows.length === 0 ? <Empty>No rows for this period and scope.</Empty> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <caption style={{ position: "absolute", left: -9999 }}>{r.title}</caption>
              <thead><tr>{r.columns.map((c) => <th key={c.key} scope="col" style={th}>{c.header}</th>)}</tr></thead>
              <tbody>{r.rows.map((row, i) => <tr key={i}>{r.columns.map((c) => <td key={c.key} style={{ ...td, textAlign: typeof row[c.key] === "number" ? "right" : "left" }}>{formatCell(row[c.key] ?? null)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
        {r.truncated && <p role="alert">Only the first {r.rowLimit.toLocaleString("en-US")} rows are shown. Narrow the period to see the rest.</p>}
      </section>
    </article>
  );
}
