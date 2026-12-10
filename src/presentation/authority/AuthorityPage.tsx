"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api } from "@/presentation/shell/apiClient";
import { isObj } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, StatusBadge, Table, inputStyle, td, when } from "@/presentation/shell/ui";

interface AuthorityDto { authorityId: string; userId: string; userEmail?: string | null; userFullName?: string | null; userRoleName?: string | null; tenderTitle?: string | null; scope: { tenderId?: string } | string; status: string; assignedAt: string; expiresAt: string | null }
export const authorityRows = (data: unknown): AuthorityDto[] => {
  if (!isObj(data)) return [];
  const list = data.assignments ?? data.authorities ?? data.items;
  return Array.isArray(list) ? (list as AuthorityDto[]) : [];
};
export interface AuthorityForm { userEmail: string; tenderId: string; expiresAt: string }
export function authorityProblems(f: AuthorityForm): Partial<Record<keyof AuthorityForm, string>> {
  const p: Partial<Record<keyof AuthorityForm, string>> = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.userEmail.trim())) p.userEmail = "Enter the approver's account email.";
  if (!/^\S{1,100}$/.test(f.tenderId.trim())) p.tenderId = "Enter the tender ID.";
  if (f.expiresAt !== "" && Number.isNaN(Date.parse(f.expiresAt))) p.expiresAt = "Enter a valid date.";
  return p;
}

/** Award authority management (Administrator): who may decide the award of which tender. The server refuses everyone else and enforces the rules. */
export function AuthorityPage() {
  const { state, reload } = useResource(() => api<unknown>("GET", "/api/authority-assignments"), []);
  const [f, setF] = useState<AuthorityForm>({ userEmail: "", tenderId: "", expiresAt: "" });
  const [errors, setErrors] = useState<ReturnType<typeof authorityProblems>>({});
  const [revoke, setRevoke] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const done = (r: { ok: boolean; message: string }) => { setBusy(false); setRevoke(null); setReason(""); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) reload(); };
  const assign = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = authorityProblems(f); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST", "/api/authority-assignments", { userEmail: f.userEmail.trim().toLowerCase(), tenderId: f.tenderId.trim(), ...(f.expiresAt ? { expiresAt: new Date(f.expiresAt).toISOString() } : {}) }).then((r) => { done(r); if (r.ok) setF({ userEmail: "", tenderId: "", expiresAt: "" }); });
  };
  return (
    <Page title="Award approval authority" intro="Only a person with a valid authority for a tender can decide its award.">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <Alert kind="error">Please <Link href="/login?next=/authority">sign in</Link> to continue.</Alert>}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = authorityRows(state.data);
        return rows.length === 0 ? <Empty>No authority assignments.</Empty> : (
          <Table caption="Authority assignments" head={["Approver", "Tender", "Assigned", "Expires", "Status", ""]}>
            {rows.map((a) => { const tenderId = typeof a.scope === "string" ? a.scope : a.scope.tenderId ?? ""; return <tr key={a.authorityId}><td style={td}><div>{a.userFullName ?? a.userId}</div><div><small>{a.userEmail ?? a.userId}{a.userRoleName ? ` · ${a.userRoleName}` : ""}</small></div></td><td style={td}><div>{tenderId ? <Link href={`/tenders/${encodeURIComponent(tenderId)}`}>{a.tenderTitle ?? tenderId}</Link> : (a.tenderTitle ?? "")}</div><div><small>{tenderId}</small></div></td><td style={td}>{when(a.assignedAt)}</td><td style={td}>{when(a.expiresAt)}</td><td style={td}><StatusBadge status={a.status} /></td><td style={td}>{a.status === "Active" && <Btn kind="danger" onClick={() => setRevoke(a.authorityId)} disabled={busy}>Revoke</Btn>}</td></tr>; })}
          </Table>
        );
      })()}
      <form onSubmit={assign} noValidate style={{ maxWidth: 480, marginTop: 16 }}>
        <h2>Assign authority</h2>
        <Field label="Approver email" id="aEmail" error={errors.userEmail} hint="Use the approver's account email (not a supplier)."><input id="aEmail" type="email" value={f.userEmail} onChange={(e) => setF({ ...f, userEmail: e.target.value })} style={inputStyle} /></Field>
        <Field label="Tender ID" id="aTender" error={errors.tenderId}><input id="aTender" value={f.tenderId} onChange={(e) => setF({ ...f, tenderId: e.target.value })} style={inputStyle} /></Field>
        <Field label="Expires (optional)" id="aExp" error={errors.expiresAt}><input id="aExp" type="date" value={f.expiresAt} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} style={inputStyle} /></Field>
        <Btn type="submit" kind="primary" disabled={busy}>Assign</Btn>
      </form>
      {revoke && (
        <ConfirmDialog title="Revoke this authority?" body="The person can no longer decide awards for this tender." confirmLabel="Revoke" busy={busy} onCancel={() => setRevoke(null)} onConfirm={() => { if (reason.trim() === "") { setMessage({ kind: "error", text: "A reason is required." }); setRevoke(null); return; } setBusy(true); void api("POST", `/api/authority-assignments/${encodeURIComponent(revoke)}/revoke`, { reason: reason.trim() }).then(done); }}>
          <Field label="Reason" id="rReason"><textarea id="rReason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={inputStyle} /></Field>
        </ConfirmDialog>
      )}
    </Page>
  );
}
