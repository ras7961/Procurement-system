import type { ReactNode } from "react";
import { barWidths, total, type Labelled, type SeriesPoint } from "./analyticsView";

// Chart colours come from the theme (globals.css): green, gold, red, blue, clay, brown.
const COLORS = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)"];

/** Horizontal bars. Every bar carries its number as TEXT, so the chart is readable without colour and by screen readers. */
export function BarList({ title, rows, emptyText = "No data for this period." }: { title: string; rows: Labelled[]; emptyText?: string }) {
  const widths = barWidths(rows.map((r) => r.count));
  return (
    <figure style={{ margin: 0 }} aria-label={title}>
      <figcaption className="chart-title">{title}</figcaption>
      {total(rows) === 0 ? <p style={{ color: "var(--muted)", margin: 0 }}>{emptyText}</p> : (
        <ul className="bars">
          {rows.map((r, i) => (
            <li key={r.label} className="bar-row">
              <span style={{ overflowWrap: "anywhere" }}>{r.label}</span>
              <span aria-hidden="true" className="bar-track"><span className="bar-fill" style={{ width: `${widths[i]}%`, background: COLORS[i % COLORS.length] }} /></span>
              <strong>{r.count.toLocaleString("en-US")}</strong>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

/** A column chart over time (days, weeks or months). The exact numbers are also available as a table. */
export function TrendChart({ title, points, unit }: { title: string; points: SeriesPoint[]; unit: string }) {
  const widths = barWidths(points.map((p) => p.count));
  const sum = total(points);
  return (
    <figure style={{ margin: 0 }} aria-label={title}>
      <figcaption className="chart-title">{title} <span style={{ fontWeight: 400, color: "var(--muted)" }}>({sum.toLocaleString("en-US")} in total, per {unit})</span></figcaption>
      {sum === 0 ? <p style={{ color: "var(--muted)", margin: 0 }}>No activity in this period.</p> : (
        <>
          <div role="img" aria-label={`${title}: ${sum} in total across ${points.length} ${unit}s`} className="trend">
            {points.map((p, i) => <span key={p.bucket} className="trend-col" title={`${p.bucket}: ${p.count}`} style={{ flex: "1 0 4px", minWidth: 4, height: `${Math.max(widths[i]!, p.count > 0 ? 4 : 0)}%`, ...(p.count > 0 ? {} : { background: "transparent" }), animationDelay: `${Math.min(i * 12, 600)}ms` }} />)}
          </div>
          <div className="trend-axis"><span>{points[0]?.bucket}</span><span>{points[points.length - 1]?.bucket}</span></div>
          <details style={{ marginTop: 6 }}>
            <summary>Show the numbers</summary>
            <div style={{ maxHeight: 220, overflow: "auto" }}>
              <table style={{ borderCollapse: "collapse", width: "100%" }}>
                <caption style={{ position: "absolute", left: -9999 }}>{title}</caption>
                <thead><tr><th scope="col" style={th}>{unit[0]!.toUpperCase() + unit.slice(1)}</th><th scope="col" style={{ ...th, textAlign: "right" }}>Count</th></tr></thead>
                <tbody>{points.map((p) => <tr key={p.bucket}><td style={td}>{p.bucket}</td><td style={{ ...td, textAlign: "right" }}>{p.count}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </figure>
  );
}
export const th = { textAlign: "left" as const, padding: "6px 8px", borderBottom: "2px solid var(--gold)", whiteSpace: "nowrap" as const };
export const td = { padding: "6px 8px", borderBottom: "1px solid var(--border-soft)" };

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className="panel">{children}</section>;
}
