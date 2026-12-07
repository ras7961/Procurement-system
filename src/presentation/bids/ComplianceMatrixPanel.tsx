"use client";
import { useState } from "react";
import { api } from "@/presentation/shell/apiClient";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { Alert, Btn, Loading, StatusBadge, Table, card, inputStyle, td, when } from "@/presentation/shell/ui";

interface Row {
  kind: "requirement" | "criterion"; index: number; text: string;
  indicator: { status: string; coverage: number | null; evidence: Array<{ source: string; excerpt: string }>; missingTerms: string[] };
  review: { decision: string; note: string | null; reviewedAt: string } | null;
}
interface Matrix {
  tender: { title: string; status: string }; rows: Row[]; filesRead: string[]; filesNotRead: string[]; notice: string;
  aiObservations: { analysisDate: string; summary: string | null; observations: Array<{ statement: string; severity?: string }> } | null;
}
export const DECISIONS = ["Confirmed met", "Partially met", "Not met", "Needs clarification"];

function ReviewCell({ bidId, row, canReview, onSaved }: { bidId: string; row: Row; canReview: boolean; onSaved: (label: string) => void }) {
  const [decision, setDecision] = useState(row.review?.decision ?? "");
  const [note, setNote] = useState(row.review?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canReview) return <>{row.review ? <><StatusBadge status={row.review.decision} />{row.review.note ? <div>{row.review.note}</div> : null}</> : "Not reviewed"}</>;
  const label = `${row.kind} ${row.index + 1}`;
  const save = () => {
    if (decision === "" || busy) { if (decision === "") setError("Choose a decision."); return; }
    setBusy(true); setError(null);
    void api("PUT", `/api/bids/${encodeURIComponent(bidId)}/compliance-matrix`, { kind: row.kind, index: row.index, decision, ...(note.trim() ? { note: note.trim() } : {}) }).then((r) => { setBusy(false); if (r.ok) onSaved(`${row.kind === "requirement" ? "Requirement" : "Criterion"} ${row.index + 1}`); else setError(r.message); });
  };
  return (
    <div>
      <select aria-label={`Decision for ${label}`} value={decision} onChange={(e) => setDecision(e.target.value)} style={inputStyle}><option value="">Not reviewed</option>{DECISIONS.map((d) => <option key={d}>{d}</option>)}</select>
      <input aria-label={`Note for ${label}`} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" style={inputStyle} />
      <Btn onClick={save} disabled={busy}>{busy ? "Saving…" : "Save review"}</Btn>
      {row.review && <div style={{ fontSize: "0.85em" }}>Saved decision: {row.review.decision} ({when(row.review.reviewedAt)})</div>}
      {error && <div role="alert" style={{ color: "var(--danger)" }}>{error}</div>}
    </div>
  );
}

/** Compliance matrix: the tender's own requirements and criteria against this bid. Indicators are keyword evidence, never a score. */
export function ComplianceMatrixPanel({ bidId }: { bidId: string }) {
  const me = useSession();
  const [savedFor, setSavedFor] = useState<string | null>(null);
  const { state, reload } = useResource(() => api<{ matrix: Matrix }>("GET", `/api/bids/${encodeURIComponent(bidId)}/compliance-matrix`), [bidId]);
  if (state.kind === "loading") return <Loading>Loading compliance matrix…</Loading>;
  if (state.kind !== "ready") return <Alert kind="info">The compliance matrix is available once the tender is closed.</Alert>;
  const m = state.data.matrix;
  const canReview = me?.roleName === "Evaluation Committee";
  const saved = (label: string) => { setSavedFor(label); reload(); };
  return (
    <section style={card} aria-label="Compliance matrix">
      <h3>Compliance matrix</h3>
      <Alert kind="info">{m.notice}</Alert>
      {savedFor && <Alert kind="success">Review saved for {savedFor}.</Alert>}
      {!canReview && <p>Only Evaluation Committee members record a reviewer decision; other roles see it read-only.</p>}
      {m.filesNotRead.length > 0 && <Alert kind="info">Not read (a person must open these): {m.filesNotRead.join(", ")}</Alert>}
      {m.rows.length === 0 ? <p>This tender lists no requirements or criteria.</p> : (
        <Table caption="Compliance matrix" head={["Type", "Requirement or criterion", "Indicator", "Evidence", "Missing information", "Reviewer decision"]}>
          {m.rows.map((r) => (
            <tr key={`${r.kind}-${r.index}`}>
              <td style={td}>{r.kind === "requirement" ? "Requirement" : "Criterion"}</td>
              <td style={td}>{r.text}</td>
              <td style={td}><StatusBadge status={r.indicator.status} />{r.indicator.coverage !== null ? <div>{Math.round(r.indicator.coverage * 100)}% of key terms</div> : null}</td>
              <td style={td}>{r.indicator.evidence.length === 0 ? "None found" : r.indicator.evidence.map((e, i) => <blockquote key={i} style={{ margin: "0 0 6px" }}>“{e.excerpt}” <em>({e.source})</em></blockquote>)}</td>
              <td style={td}>{r.indicator.missingTerms.length === 0 ? "None" : r.indicator.missingTerms.join(", ")}</td>
              <td style={td}><ReviewCell bidId={bidId} row={r} canReview={canReview} onSaved={saved} /></td>
            </tr>
          ))}
        </Table>
      )}
      {m.aiObservations ? (
        <div>
          <h4>AI observations (advisory, {when(m.aiObservations.analysisDate)})</h4>
          {m.aiObservations.summary && <p>{m.aiObservations.summary}</p>}
          <ul>{m.aiObservations.observations.map((o, i) => <li key={i}>{o.statement}</li>)}</ul>
        </div>
      ) : <p>No AI compliance check has been requested for this bid yet. Request one from the tender&apos;s AI analysis page.</p>}
    </section>
  );
}
