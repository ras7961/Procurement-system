"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { AwardedNotice } from "@/presentation/contracts/AwardReference";
import { CommitteeEvaluationReview } from "./EvaluationReview";
import { ReevaluationPanel } from "./ReevaluationPanel";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, td, when } from "@/presentation/shell/ui";

export interface AwardDto { awardId: string; tenderId: string; evaluationReportId: string; recommendedBidId: string; selectedSupplierId: string; status: string; createdAt: string; version: number; decisions?: DecisionDto[] }
export interface DecisionDto { decision: string; decidedBy: string; decidedAt: string; justification: string }
const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;
export const JUSTIFICATION_MAX = 2000;
export type AwardDecision = "approve" | "reject" | "return";
export const DECISION_TEXT: Record<AwardDecision, { label: string; confirm: string }> = {
  approve: { label: "Approve award", confirm: "You are recording your own decision to approve this recommended award. This is final and is recorded with your name." },
  reject: { label: "Reject award", confirm: "You are recording your decision to reject this award. This is final." },
  return: { label: "Return for reevaluation", confirm: "The evaluation committee will be asked to reevaluate. The award stays on record as returned." },
};
export const justificationProblem = (text: string): string | null => (text.trim() === "" ? "A justification is required." : text.trim().length > JUSTIFICATION_MAX ? `At most ${JUSTIFICATION_MAX} characters.` : null);

/** Award list: pending awards are recommendations awaiting a human decision. The server applies authority and conflict rules to who sees what. */
export function AwardListPage() {
  const [status, setStatus] = useState("");
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<unknown>("GET", `/api/awards${qs({ status, limit: 20, skip })}`), [status, skip]);
  return (
    <Page title="Awards" intro="Awards appear here after committee evaluation is submitted. Admin assigns an approval broker; the assigned broker approves/rejects.">
      <Field label="Status" id="as"><select id="as" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{["PendingApproval", "Approved", "Rejected", "ReturnedForReevaluation"].map((s) => <option key={s}>{s}</option>)}</select></Field>
      {state.kind === "loading" && <Loading>Loading awards…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/awards" />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<AwardDto>(state.data, "awards");
        return <>{rows.length === 0 ? <Empty>No awards to show. An award is created after committee evaluation is submitted for a closed tender.</Empty> : <Table caption="Awards" head={["Created", "Tender", "Status", ""]}>{rows.map((a) => <tr key={a.awardId}><td style={td}>{when(a.createdAt)}</td><td style={td}><Link href={`/tenders/${encodeURIComponent(a.tenderId)}`}>{a.tenderId.slice(0, 8)}</Link></td><td style={td}><StatusBadge status={a.status} /></td><td style={td}><Link href={`/awards/${encodeURIComponent(a.awardId)}`}>Open</Link></td></tr>)}</Table>}<Pager skip={skip} limit={20} count={rows.length} onSkip={setSkip} /></>;
      })()}
    </Page>
  );
}

/** Award details and decision. The decision buttons are offered for a pending award; the server checks the person's authority, conflicts and separation of duties. */
export function AwardDetailPage({ awardId }: { awardId: string }) {
  const me = useSession();
  const { state, reload } = useResource(() => api<{ award: AwardDto }>("GET", `/api/awards/${encodeURIComponent(awardId)}`), [awardId]);
  const [pending, setPending] = useState<AwardDecision | null>(null);
  const [justification, setJustification] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const problem = justificationProblem(justification);
  const decide = (d: AwardDecision) => {
    if (busy || problem !== null) return;
    setBusy(true);
    void api("POST", `/api/awards/${encodeURIComponent(awardId)}/${d}`, { justification: justification.trim() }).then((r) => { setBusy(false); setPending(null); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) { setJustification(""); reload(); } });
  };
  return (
    <Page title="Award">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next={`/awards/${awardId}`} />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const a = state.data.award;
        const canDecide = a.status === "PendingApproval" && me !== null && me !== undefined && me.roleName !== "Supplier";
        return (
          <>
            <section style={card} aria-label="Award"><h2 style={{ marginTop: 0 }}>Recommended award <StatusBadge status={a.status} /></h2>
              <p>Created {when(a.createdAt)} · <Link href={`/tenders/${encodeURIComponent(a.tenderId)}`}>Tender</Link> · <Link href={`/tenders/${encodeURIComponent(a.tenderId)}/evaluation`}>Evaluation</Link> · <Link href={`/suppliers/${encodeURIComponent(a.selectedSupplierId)}`}>Selected supplier</Link></p>
              <p><strong>Committee evaluation is submitted. Admin assigns an approval broker, then that broker approves or rejects.</strong></p></section>
            {me?.roleName !== "Supplier" && <CommitteeEvaluationReview tenderId={a.tenderId} selectedSupplierId={a.selectedSupplierId} recommendedBidId={a.recommendedBidId} />}
            {me?.roleName === "Administrator" && a.status !== "Approved" && <AssignAwardApprover tenderId={a.tenderId} />}
            {message && <Alert kind={message.kind}>{message.text}</Alert>}
            {a.status === "Approved" && me?.roleName !== "Supplier" && <AwardedNotice awardId={a.awardId} />}
            {a.decisions && a.decisions.length > 0 && (
              <section aria-label="Decision history" style={{ marginTop: 16 }}>
                <h3>Decision history</h3>
                <Table caption="Recorded award decisions" head={["When", "Decision", "Decided by", "Justification"]}>
                  {a.decisions.map((d, i) => <tr key={`${d.decidedAt}-${i}`}><td style={td}>{when(d.decidedAt)}</td><td style={td}><StatusBadge status={d.decision} /></td><td style={td}>{d.decidedBy.slice(0, 8)}</td><td style={td}>{d.justification}</td></tr>)}
                </Table>
              </section>
            )}
            {a.status === "Approved" && me?.roleName !== "Supplier" && <p><Link href={`/contracts/new?awardId=${encodeURIComponent(a.awardId)}`}>Create the contract from this award</Link></p>}
            {canDecide && (
              <section aria-label="Decision" style={{ marginTop: 16, maxWidth: 560 }}>
                <h3>Decision</h3>
                <Field label="Justification (required)" id="justification" error={justification === "" ? null : problem}><textarea id="justification" rows={4} value={justification} onChange={(e) => setJustification(e.target.value)} style={inputStyle} /></Field>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{(Object.keys(DECISION_TEXT) as AwardDecision[]).map((d) => <Btn key={d} kind={d === "approve" ? "primary" : "default"} disabled={busy || problem !== null} onClick={() => setPending(d)}>{DECISION_TEXT[d].label}</Btn>)}</div>
                <p><small>Only people with a valid approval authority for this tender and no conflict can record a decision; others will be refused.</small></p>
              </section>
            )}
            {me?.roleName !== "Supplier" && <ReevaluationPanel tenderId={a.tenderId} awardId={a.awardId} awardStatus={a.status} role={me?.roleName} />}
            {pending && <ConfirmDialog title={DECISION_TEXT[pending].label} body={DECISION_TEXT[pending].confirm} confirmLabel={DECISION_TEXT[pending].label} busy={busy} onCancel={() => setPending(null)} onConfirm={() => decide(pending)} />}
          </>
        );
      })()}
    </Page>
  );
}
function AssignAwardApprover({ tenderId }: { tenderId: string }) {
  const [userEmail, setUserEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail.trim())) { setMsg({ kind: "error", text: "Enter the broker's account email." }); return; }
    setBusy(true);
    void api("POST", "/api/authority-assignments", { userEmail: userEmail.trim().toLowerCase(), tenderId }).then((r) => { setBusy(false); setMsg({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) setUserEmail(""); });
  };
  return (
    <form onSubmit={submit} noValidate style={{ ...card, marginTop: 16, maxWidth: 520 }} aria-label="Assign approval broker">
      <h3 style={{ marginTop: 0 }}>Assign approval broker</h3>
      <p><small>Committee result is ready. Pick the broker (by account email) who should approve/reject this award.</small></p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Field label="Broker email" id="approverEmail"><input id="approverEmail" type="email" value={userEmail} onChange={(e) => setUserEmail(e.target.value)} style={inputStyle} /></Field>
      <Btn type="submit" kind="primary" disabled={busy}>Assign broker</Btn>
    </form>
  );
}
