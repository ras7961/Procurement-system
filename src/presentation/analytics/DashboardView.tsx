import { Loading } from "@/presentation/shell/ui";
import Link from "next/link";
import { BarList, Panel, TrendChart, td, th } from "./charts";
import { PeriodFilter, type PeriodFilterProps } from "./PeriodFilter";
import { quickActionsFor } from "@/presentation/shell/navigation";
import { shortDate, type DashboardData, type Screen } from "./analyticsView";

export interface DashboardViewProps { screen: Screen<DashboardData>; filter: PeriodFilterProps; onRetry: () => void }

/** The dashboard as a pure function of its state: summary cards first, then charts. Detailed rows live in Reports. */
export function DashboardView({ screen, filter, onRetry }: DashboardViewProps) {
  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: "0 1rem 3rem" }}>
      <h1 style={{ marginBottom: 4 }}>Procurement dashboard</h1>
      <p style={{ marginTop: 0, color: "var(--muted)" }}>Summary figures and trends. For row-level detail and CSV files use <Link href="/reports">Reports</Link>.</p>
      <PeriodFilter {...filter} />
      {screen.kind === "loading" && <Loading>Loading the dashboard…</Loading>}
      {screen.kind === "signed-out" && <p role="alert">Please <Link href="/login?next=/dashboard">sign in</Link> to see the dashboard.</p>}
      {screen.kind === "forbidden" && <p role="alert">Your account may not view the dashboard.</p>}
      {screen.kind === "error" && <p role="alert">{screen.message} <button type="button" onClick={onRetry}>Try again</button></p>}
      {screen.kind === "ready" && <Ready d={screen.data} />}
    </main>
  );
}

function Ready({ d }: { d: DashboardData }) {
  const period = d.period.from === null && d.period.to === null ? "all time" : `${d.period.from ?? "the beginning"} to ${d.period.to}`;
  const grid = { display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", marginTop: 16 } as const;
  return (
    <>
      <p style={{ color: "var(--muted)" }}>Showing <strong>{d.viewer.scope}</strong> ({d.viewer.role}). Period: {period}, {d.period.timeZone}. Generated {new Date(d.generatedAt).toLocaleString()}.</p>
      {quickActionsFor(d.viewer.role).length > 0 && (
        <nav aria-label="Quick actions" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
          {quickActionsFor(d.viewer.role).map((a) => <a key={a.href} href={a.href} className="quick-action">{a.label}</a>)}
        </nav>
      )}
      <section aria-label="Summary metrics">
        <h2 style={{ fontSize: 18 }}>Summary</h2>
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
          {d.cards.map((c) => (
            <li key={c.key} className="stat-card">
              <div className="stat-value">{c.value.toLocaleString("en-US")}</div>
              <div>{c.label}</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>{c.basis === "current" ? "right now" : "in the period"}</div>
            </li>
          ))}
        </ul>
      </section>
      {d.notes.map((n) => <p key={n} role="note" className="note-strip">{n}</p>)}
      <div style={grid}>
        {d.tenders && <Panel title="Tender activity"><TrendChart title="Tenders created" points={d.tenders.activity} unit={d.period.granularity} /></Panel>}
        {d.tenders && <Panel title="Tender status"><BarList title="Tender status" rows={d.tenders.status} /></Panel>}
        {d.bids && <Panel title="Bid submissions"><TrendChart title="Bids submitted" points={d.bids.trend} unit={d.period.granularity} /></Panel>}
        {d.bids && <Panel title="Bid status"><BarList title="Bid status" rows={d.bids.status} /></Panel>}
        {d.bids?.byTender && <Panel title="Bid participation by tender"><BarList title="Bids received per tender" rows={d.bids.byTender.map((r) => ({ label: r.title, count: r.received }))} emptyText="No bids on closed tenders in this period." /></Panel>}
        {d.awards && <Panel title="Award status"><BarList title="Award status (current award per tender)" rows={d.awards.status} /></Panel>}
        {d.contracts && <Panel title="Contract status"><BarList title="Contract status (created in the period)" rows={d.contracts.status} /></Panel>}
        {d.milestones && <Panel title="Milestones"><BarList title="Milestone status (now)" rows={[...d.milestones.status, { label: "Overdue (derived)", count: d.milestones.overdue }, { label: "Due in the next 30 days", count: d.milestones.upcoming }]} /></Panel>}
        {d.suppliers && <Panel title="Suppliers"><BarList title={`Suppliers registered in the period: ${d.suppliers.registered}`} rows={d.suppliers.verification} /></Panel>}
      </div>
      <div style={grid}>
        {d.contracts && (
          <Panel title="Contracts approaching completion">
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Contracts ending within 60 days</h3>
            {d.contracts.endingSoon.length === 0 ? <p style={{ margin: 0, color: "var(--muted)" }}>None.</p> : (
              <div style={{ overflowX: "auto" }}><table style={{ borderCollapse: "collapse", width: "100%" }}><thead><tr><th scope="col" style={th}>Contract</th><th scope="col" style={th}>Ends</th></tr></thead><tbody>{d.contracts.endingSoon.map((c) => <tr key={c.contractReference}><td style={td}>{c.contractTitle}</td><td style={td}>{shortDate(c.endDate)}</td></tr>)}</tbody></table></div>
            )}
          </Panel>
        )}
        {d.suppliers && (
          <Panel title="Supplier activity">
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Most active suppliers</h3>
            {d.suppliers.activity.length === 0 ? <p style={{ margin: 0, color: "var(--muted)" }}>No supplier activity in this period.</p> : (
              <div style={{ overflowX: "auto" }}><table style={{ borderCollapse: "collapse", width: "100%" }}><thead><tr><th scope="col" style={th}>Supplier</th><th scope="col" style={{ ...th, textAlign: "right" }}>Bids</th><th scope="col" style={{ ...th, textAlign: "right" }}>Contracts</th></tr></thead><tbody>{d.suppliers.activity.map((s) => <tr key={s.companyName}><td style={td}>{s.companyName}</td><td style={{ ...td, textAlign: "right" }}>{s.bids}</td><td style={{ ...td, textAlign: "right" }}>{s.contracts}</td></tr>)}</tbody></table></div>
            )}
          </Panel>
        )}
        {d.performance && (
          <Panel title="Supplier performance summary">
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Completed performance evaluations</h3>
            {d.performance.length === 0 ? <p style={{ margin: 0, color: "var(--muted)" }}>No completed evaluations.</p> : (
              <div style={{ overflowX: "auto" }}><table style={{ borderCollapse: "collapse", width: "100%" }}><thead><tr><th scope="col" style={th}>Supplier</th><th scope="col" style={{ ...th, textAlign: "right" }}>Evaluations</th><th scope="col" style={{ ...th, textAlign: "right" }}>Average score</th></tr></thead><tbody>{d.performance.map((s) => <tr key={s.companyName}><td style={td}>{s.companyName}</td><td style={{ ...td, textAlign: "right" }}>{s.completedEvaluations}</td><td style={{ ...td, textAlign: "right" }}>{s.averageOverallScore ?? "—"}</td></tr>)}</tbody></table></div>
            )}
            <p style={{ fontSize: 12, color: "var(--muted)", marginBottom: 0 }}>Plain averages of human evaluations; no ranking.</p>
          </Panel>
        )}
      </div>
      <section aria-label="Metric definitions" style={{ marginTop: 24 }}>
        <details>
          <summary>How each figure is calculated</summary>
          <dl>{d.definitions.map((x) => <div key={x.key} style={{ marginBottom: 8 }}><dt style={{ fontWeight: 600 }}>{d.cards.find((c) => c.key === x.key)?.label ?? x.key}</dt><dd style={{ margin: 0 }}>{x.text}</dd></div>)}</dl>
        </details>
      </section>
    </>
  );
}
