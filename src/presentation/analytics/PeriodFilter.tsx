import { PRESETS, type PeriodChoice, type PresetId } from "./analyticsView";

export interface PeriodFilterProps {
  value: PeriodChoice;
  timeZone: string;
  problem: string | null;
  onChange: (value: PeriodChoice) => void;
  onPreset: (id: PresetId) => void;
  onApply: () => void;
  busy: boolean;
}

/** Date-range filter. Days are calendar days in the browser's time zone, which is sent to the server so the boundaries are the user's own. */
export function PeriodFilter(p: PeriodFilterProps) {
  const field = { display: "grid", gap: 2, fontSize: 14 } as const;
  return (
    <form aria-label="Reporting period" onSubmit={(e) => { e.preventDefault(); p.onApply(); }} style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end", margin: "12px 0" }}>
      <label style={field}>From<input type="date" value={p.value.from} onChange={(e) => p.onChange({ ...p.value, from: e.target.value })} aria-invalid={p.problem !== null} /></label>
      <label style={field}>To<input type="date" value={p.value.to} onChange={(e) => p.onChange({ ...p.value, to: e.target.value })} aria-invalid={p.problem !== null} /></label>
      <button type="submit" disabled={p.busy || p.problem !== null}>Apply</button>
      <span role="group" aria-label="Quick periods" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {PRESETS.map((x) => <button key={x.id} type="button" onClick={() => p.onPreset(x.id)} disabled={p.busy}>{x.label}</button>)}
      </span>
      <span style={{ fontSize: 13, color: "var(--muted)" }}>Time zone: {p.timeZone}. Both days are included.</span>
      {p.problem !== null && <span role="alert" style={{ color: "var(--danger)", flexBasis: "100%" }}>{p.problem}</span>}
    </form>
  );
}
