"use client";
import { useState, type FormEvent } from "react";
import { api } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, StatusBadge, Table, inputStyle, money, td, when } from "@/presentation/shell/ui";
import { amendmentChanges, amendmentProblems, canCompletePerformance, EMPTY_AMENDMENT, EMPTY_PERFORMANCE, performanceBody, performanceForm, performanceProblems, SCORE_FIELDS, type AmendmentDto, type AmendmentForm, type PerformanceDto, type PerformanceForm } from "./contractView";

type Msg = { kind: "error" | "success"; text: string } | null;

/** Contract amendments (SRS contract change control): history plus a form for staff. Amendments are recorded, never edited or removed. */
export function AmendmentsPanel({ contractId, staff, editable, onChanged }: { contractId: string; staff: boolean; editable: boolean; onChanged: () => void }) {
  const base = `/api/contracts/${encodeURIComponent(contractId)}/amendments`;
  const list = useResource(() => api<unknown>("GET", base), [contractId]);
  const [f, setF] = useState<AmendmentForm>(EMPTY_AMENDMENT);
  const [errors, setErrors] = useState<ReturnType<typeof amendmentProblems>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Msg>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = amendmentProblems(f); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST", base, { reason: f.reason.trim(), effectiveDate: f.effectiveDate, changes: amendmentChanges(f) }).then((r) => {
      setBusy(false); setMessage({ kind: r.ok ? "success" : "error", text: r.message });
      if (r.ok) { setF(EMPTY_AMENDMENT); list.reload(); onChanged(); }
    });
  };
  const set = (k: keyof AmendmentForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <section aria-label="Amendments" style={{ marginTop: 24 }}>
      <h2>Amendments</h2>
      {list.state.kind === "loading" && <Loading>Loading amendments…</Loading>}
      {list.state.kind === "error" && <Alert kind="error">{list.state.message}</Alert>}
      {list.state.kind === "forbidden" && <Alert kind="error">Amendments are not available to you.</Alert>}
      {list.state.kind === "ready" && (() => {
        const rows = listOf<AmendmentDto>(list.state.data, "amendments");
        return rows.length === 0 ? <Empty>No amendments recorded.</Empty> : (
          <Table caption="Amendment history" head={["#", "Effective", "Reason", "Changes", "Recorded"]}>
            {rows.map((a) => <tr key={a.amendmentId}><td style={td}>{a.sequence}</td><td style={td}>{a.effectiveDate.slice(0, 10)}</td><td style={td}>{a.reason}</td><td style={td}>{a.changes.map((c) => <div key={c.field}><strong>{c.field}</strong>: {typeof c.previousValue === "number" ? money(c.previousValue) : String(c.previousValue).slice(0, 80)} → {typeof c.newValue === "number" ? money(c.newValue) : String(c.newValue).slice(0, 80)}</div>)}</td><td style={td}>{when(a.recordedAt)}</td></tr>)}
          </Table>
        );
      })()}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {staff && editable && (
        <form onSubmit={submit} noValidate style={{ maxWidth: 520, marginTop: 12 }}>
          <h3>Record an amendment</h3>
          <Field label="Reason" id="amReason" required error={errors.reason}><textarea id="amReason" rows={2} value={f.reason} onChange={set("reason")} style={inputStyle} /></Field>
          <Field label="Effective date" id="amDate" required error={errors.effectiveDate}><input id="amDate" type="date" value={f.effectiveDate} onChange={set("effectiveDate")} style={inputStyle} /></Field>
          <Field label="New contract amount (optional)" id="amAmount" error={errors.contractAmount}><input id="amAmount" inputMode="decimal" value={f.contractAmount} onChange={set("contractAmount")} style={inputStyle} /></Field>
          <Field label="New end date (optional)" id="amEnd" error={errors.endDate}><input id="amEnd" type="date" value={f.endDate} onChange={set("endDate")} style={inputStyle} /></Field>
          <Field label="New terms and conditions (optional)" id="amTerms"><textarea id="amTerms" rows={2} value={f.termsAndConditions} onChange={set("termsAndConditions")} style={inputStyle} /></Field>
          <Field label="New description (optional)" id="amDesc"><textarea id="amDesc" rows={2} value={f.contractDescription} onChange={set("contractDescription")} style={inputStyle} /></Field>
          {errors.changes && <Alert kind="error">{errors.changes}</Alert>}
          <Btn type="submit" disabled={busy}>Record amendment</Btn>
        </form>
      )}
    </section>
  );
}

/** Supplier performance records for one contract: human-entered scores (0–100), completed explicitly. No AI scoring. */
export function PerformancePanel({ contractId, staff }: { contractId: string; staff: boolean }) {
  const base = `/api/contracts/${encodeURIComponent(contractId)}/performance`;
  const list = useResource(() => api<unknown>("GET", base), [contractId]);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [f, setF] = useState<PerformanceForm>(EMPTY_PERFORMANCE);
  const [errors, setErrors] = useState<ReturnType<typeof performanceProblems>>({});
  const [completing, setCompleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Msg>(null);
  const done = (r: { ok: boolean; message: string }) => { setBusy(false); setCompleting(null); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) { setEditing(null); list.reload(); } };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (busy || editing === null) return;
    const p = performanceProblems(f); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST" as const, base, performanceBody(f)).then(done);
  };
  const update = (e: FormEvent) => {
    e.preventDefault();
    if (busy || editing === null || editing === "new") return;
    const p = performanceProblems(f); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("PATCH", `${base}/${encodeURIComponent(editing)}`, performanceBody(f)).then(done);
  };
  const complete = (id: string) => { if (busy) return; setBusy(true); void api("POST", `${base}/${encodeURIComponent(id)}/complete`, {}).then(done); };
  const label: Record<(typeof SCORE_FIELDS)[number], string> = { deliveryScore: "Delivery", qualityScore: "Quality", complianceScore: "Compliance", communicationScore: "Communication" };
  return (
    <section aria-label="Supplier performance" style={{ marginTop: 24 }}>
      <h2>Supplier performance</h2>
      {list.state.kind === "loading" && <Loading>Loading performance records…</Loading>}
      {list.state.kind === "error" && <Alert kind="error">{list.state.message}</Alert>}
      {list.state.kind === "forbidden" && <Alert kind="error">Performance records are not available to you.</Alert>}
      {list.state.kind === "ready" && (() => {
        const rows = listOf<PerformanceDto>(list.state.data, "records");
        return rows.length === 0 ? <Empty>No performance records yet.</Empty> : (
          <Table caption="Performance records" head={["Date", "Delivery", "Quality", "Compliance", "Communication", "Overall", "Status", "Actions"]}>
            {rows.map((r) => (
              <tr key={r.performanceId}>
                <td style={td}>{when(r.evaluationDate)}</td><td style={td}>{r.deliveryScore ?? "–"}</td><td style={td}>{r.qualityScore ?? "–"}</td><td style={td}>{r.complianceScore ?? "–"}</td><td style={td}>{r.communicationScore ?? "–"}</td><td style={td}>{r.overallScore ?? "–"}</td><td style={td}><StatusBadge status={r.status} /></td>
                <td style={td}>{staff && r.status !== "Completed" && <><Btn onClick={() => { setEditing(r.performanceId); setF(performanceForm(r)); setErrors({}); }} disabled={busy}>Edit</Btn> <Btn kind="primary" onClick={() => setCompleting(r.performanceId)} disabled={busy || !canCompletePerformance(r)} title={canCompletePerformance(r) ? undefined : "Enter all four scores first"}>Complete</Btn></>}</td>
              </tr>
            ))}
          </Table>
        );
      })()}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {completing && <ConfirmDialog title="Complete this record?" body="Completing fixes the scores and computes the overall score. It cannot be edited afterwards." confirmLabel="Complete" busy={busy} onCancel={() => setCompleting(null)} onConfirm={() => complete(completing)} />}
      {staff && editing === null && <Btn onClick={() => { setEditing("new"); setF(EMPTY_PERFORMANCE); setErrors({}); }}>New performance record</Btn>}
      {staff && editing !== null && (
        <form onSubmit={editing === "new" ? save : update} noValidate style={{ maxWidth: 520, marginTop: 12 }}>
          <h3>{editing === "new" ? "New performance record" : "Edit performance record"}</h3>
          {SCORE_FIELDS.map((k) => <Field key={k} label={`${label[k]} score (0–100)`} id={`pf-${k}`} error={errors[k]}><input id={`pf-${k}`} inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={inputStyle} /></Field>)}
          <Field label="Comments" id="pfComments" error={errors.comments}><textarea id="pfComments" rows={3} value={f.comments} onChange={(e) => setF({ ...f, comments: e.target.value })} style={inputStyle} /></Field>
          <Field label="Evidence references (one per line)" id="pfEvidence" error={errors.evidence}><textarea id="pfEvidence" rows={2} value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} style={inputStyle} /></Field>
          <div style={{ display: "flex", gap: 8 }}><Btn type="submit" disabled={busy}>Save record</Btn><Btn onClick={() => setEditing(null)} disabled={busy}>Cancel</Btn></div>
        </form>
      )}
    </section>
  );
}
