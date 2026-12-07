"use client";
import Link from "next/link";
import { Fragment, useState, type FormEvent } from "react";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, td, when } from "@/presentation/shell/ui";
import { emptySupplierForm, formFromSupplier, SUPPLIER_FIELDS, supplierBody, supplierProblems, type PerformanceHistory, type SupplierDto, type SupplierForm } from "./supplierView";

const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;

function SupplierFields({ f, setF, errors }: { f: SupplierForm; setF: (f: SupplierForm) => void; errors: ReturnType<typeof supplierProblems> }) {
  return <>{SUPPLIER_FIELDS.map(([k, label]) => <Field key={k} label={label} id={k} required error={errors[k]}><input id={k} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={inputStyle} /></Field>)}</>;
}

/** Supplier Profile (own): create the profile once, then view and maintain it. Verification status is set only by staff and is shown read-only here. */
export function MySupplierProfilePage() {
  const { state, reload } = useResource(() => api<{ supplier: SupplierDto }>("GET", "/api/suppliers/me"), []);
  const [f, setF] = useState<SupplierForm>(emptySupplierForm);
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState<ReturnType<typeof supplierProblems>>({});
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const noProfile = state.kind === "forbidden"; // /me answers 404 until a profile exists
  const supplier = state.kind === "ready" ? state.data.supplier : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = supplierProblems(f); setErrors(p); setMessage(null);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void (supplier ? api("PATCH", `/api/suppliers/${encodeURIComponent(supplier.supplierId)}`, supplierBody(f)) : api("POST", "/api/suppliers", supplierBody(f))).then((r) => {
      setBusy(false);
      setMessage(r.ok ? { kind: "success", text: r.message } : { kind: "error", text: r.message });
      if (r.ok) { setEditing(false); reload(); }
    });
  };
  const form = (
    <form onSubmit={submit} noValidate style={{ maxWidth: 520 }}>
      <SupplierFields f={f} setF={setF} errors={errors} />
      {message?.kind === "error" && <Alert kind="error">{message.text}</Alert>}
      <div style={{ display: "flex", gap: 8 }}><Btn type="submit" kind="primary" disabled={busy}>{busy ? "Saving…" : supplier ? "Save changes" : "Create profile"}</Btn>{supplier && <Btn onClick={() => setEditing(false)}>Cancel</Btn>}</div>
    </form>
  );
  return (
    <Page title="My supplier profile" intro="Staff verify your company before you can bid.">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/suppliers/me" />}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {noProfile && <><p>You have not created your company profile yet.</p>{form}</>}
      {supplier && (
        <>
          {message?.kind === "success" && <Alert kind="success">{message.text}</Alert>}
          {editing ? form : (
            <section style={card} aria-label="Profile">
              <p>Verification: <StatusBadge status={supplier.verificationStatus} /></p>
              <dl className="facts">{SUPPLIER_FIELDS.map(([k, label]) => <Fragment key={k}><dt>{label}</dt><dd>{supplier[k]}</dd></Fragment>)}<dt>Registered</dt><dd>{when(supplier.registrationDate)}</dd></dl>
              <Btn onClick={() => { setF(formFromSupplier(supplier)); setEditing(true); setMessage(null); }}>Edit profile</Btn>
            </section>
          )}
        </>
      )}
    </Page>
  );
}

/** Supplier list for Brokers and Administrators (the server refuses everyone else). */
export function SupplierListPage() {
  const [status, setStatus] = useState("");
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<unknown>("GET", `/api/suppliers${qs({ verificationStatus: status, limit: 20, skip })}`), [status, skip]);
  return (
    <Page title="Suppliers" intro="Registered supplier companies.">
      <Field label="Verification" id="vs"><select id="vs" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{["Pending", "Verified", "Rejected"].map((s) => <option key={s}>{s}</option>)}</select></Field>
      {state.kind === "loading" && <Loading>Loading suppliers…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/suppliers" />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<SupplierDto>(state.data, "suppliers");
        return <>{rows.length === 0 ? <Empty>No suppliers match.</Empty> : <Table caption="Suppliers" head={["Company", "Registration no.", "Email", "Verification"]}>{rows.map((s) => <tr key={s.supplierId}><td style={td}><Link href={`/suppliers/${encodeURIComponent(s.supplierId)}`}>{s.companyName}</Link></td><td style={td}>{s.registrationNumber}</td><td style={td}>{s.email}</td><td style={td}><StatusBadge status={s.verificationStatus} /></td></tr>)}</Table>}<Pager skip={skip} limit={20} count={rows.length} onSkip={setSkip} /></>;
      })()}
    </Page>
  );
}

/** One supplier: profile, verification (confirmed) and performance history from completed contracts (no new ranking; the stored scores are shown as they are). */
export function SupplierDetailPage({ supplierId }: { supplierId: string }) {
  const me = useSession();
  const { state, reload } = useResource(() => api<{ supplier: SupplierDto }>("GET", `/api/suppliers/${encodeURIComponent(supplierId)}`), [supplierId]);
  const perf = useResource(() => api<PerformanceHistory>("GET", `/api/suppliers/${encodeURIComponent(supplierId)}/performance`), [supplierId]);
  const [pending, setPending] = useState<"Verified" | "Rejected" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const decide = (status: "Verified" | "Rejected") => {
    if (busy) return;
    setBusy(true);
    void api("POST", `/api/suppliers/${encodeURIComponent(supplierId)}/verification`, { status }).then((r) => { setBusy(false); setPending(null); setMessage(r.ok ? { kind: "success", text: r.message } : { kind: "error", text: r.message }); if (r.ok) reload(); });
  };
  const staff = me?.roleName === "Procurement Broker" || me?.roleName === "Administrator";
  return (
    <Page title="Supplier">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next={`/suppliers/${supplierId}`} />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const s = state.data.supplier;
        return (
          <>
            <section style={card} aria-label="Supplier"><h2 style={{ marginTop: 0 }}>{s.companyName} <StatusBadge status={s.verificationStatus} /></h2>
              <dl className="facts">{SUPPLIER_FIELDS.slice(1).map(([k, label]) => <Fragment key={k}><dt>{label}</dt><dd>{s[k]}</dd></Fragment>)}</dl></section>
            {message && <Alert kind={message.kind}>{message.text}</Alert>}
            {staff && s.verificationStatus === "Pending" && <div style={{ display: "flex", gap: 8, margin: "12px 0" }}><Btn kind="primary" onClick={() => setPending("Verified")} disabled={busy}>Verify</Btn><Btn kind="danger" onClick={() => setPending("Rejected")} disabled={busy}>Reject</Btn></div>}
            {pending && <ConfirmDialog title={`${pending === "Verified" ? "Verify" : "Reject"} this supplier?`} body={pending === "Verified" ? "A verified supplier may bid on published tenders." : "A rejected supplier cannot bid."} confirmLabel={pending === "Verified" ? "Verify" : "Reject"} busy={busy} onCancel={() => setPending(null)} onConfirm={() => decide(pending)} />}
            <h2>Performance</h2>
            {perf.state.kind === "loading" && <Loading>Loading…</Loading>}
            {(perf.state.kind === "forbidden" || perf.state.kind === "error") && <p>Performance information is not available.</p>}
            {perf.state.kind === "ready" && (perf.state.data.records.length === 0 ? <Empty>No performance records yet.</Empty> : <><p>{perf.state.data.completedCount} completed · average overall score {perf.state.data.averageOverallScore ?? "n/a"}</p><Table caption="Performance records" head={["Contract", "Status", "Overall score"]}>{perf.state.data.records.map((r) => <tr key={r.performanceId}><td style={td}><Link href={`/contracts/${encodeURIComponent(r.contractId)}`}>Contract</Link></td><td style={td}><StatusBadge status={r.status} /></td><td style={td}>{r.overallScore ?? ""}</td></tr>)}</Table></>)}
          </>
        );
      })()}
    </Page>
  );
}
