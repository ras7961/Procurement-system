"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { DocumentPanel } from "@/presentation/documents/DocumentPanel";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, money, td, when } from "@/presentation/shell/ui";
import { ACTION_LABEL, ACTION_PATH, NOTE_REQUIRED, REQUEST_STATUS_OPTIONS, requestActions, requestBody, requestProblems, type RequestAction, type RequestDto, type RequestForm } from "./requestView";

const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;
const PAGE = 20;

/** Procurement requests: Administrators see all; a Broker sees the submitted requests assigned to them. */
export function RequestListPage() {
  const me = useSession();
  const [status, setStatus] = useState("");
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<unknown>("GET", `/api/requests${qs({ status, limit: PAGE, skip })}`), [status, skip]);
  return (
    <Page title="Procurement requests" intro="Needs raised before a tender exists. An approved request becomes a Draft tender." actions={me?.roleName === "Administrator" ? <Link href="/requests/new">New request</Link> : undefined}>
      <Field label="Status" id="rs"><select id="rs" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{REQUEST_STATUS_OPTIONS.map((s) => <option key={s}>{s}</option>)}</select></Field>
      {state.kind === "loading" && <Loading>Loading requests…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/requests" />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<RequestDto>(state.data, "requests");
        return (
          <>
            {rows.length === 0 ? <Empty>No procurement requests to show.</Empty> : (
              <Table caption="Procurement requests" head={["Request", "Category", "Budget", "Status", "Created"]}>
                {rows.map((r) => <tr key={r.requestId}><td style={td}><Link href={`/requests/${encodeURIComponent(r.requestId)}`}>{r.title}</Link></td><td style={td}>{r.category}</td><td style={td}>{money(r.estimatedBudget)}</td><td style={td}><StatusBadge status={r.status} /></td><td style={td}>{when(r.createdAt)}</td></tr>)}
              </Table>
            )}
            <Pager skip={skip} limit={PAGE} count={rows.length} onSkip={setSkip} />
          </>
        );
      })()}
    </Page>
  );
}

interface BrokerRow { userId: string; fullName: string; email: string }
function BrokerSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { state } = useResource(() => api<unknown>("GET", `/api/users${qs({ roleName: "Procurement Broker", status: "Active", limit: 100 })}`), []);
  const brokers = state.kind === "ready" ? listOf<BrokerRow>(state.data, "users") : [];
  return <select id={id} value={value} onChange={(e) => onChange(e.target.value)} style={inputStyle}><option value="">Not assigned yet</option>{brokers.map((b) => <option key={b.userId} value={b.userId}>{b.fullName} ({b.email})</option>)}</select>;
}

/** New request (Administrator). The broker can be named now or later, but is needed before submitting. */
export function RequestFormPage() {
  const router = useRouter();
  const [f, setF] = useState<RequestForm>({ title: "", description: "", category: "", estimatedBudget: "", brokerId: "" });
  const [errors, setErrors] = useState<ReturnType<typeof requestProblems>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = requestProblems(f); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api<{ request: RequestDto }>("POST", "/api/requests", requestBody(f)).then((r) => { setBusy(false); if (r.ok) router.push(`/requests/${encodeURIComponent(r.data.request.requestId)}`); else setMessage(r.message); });
  };
  return (
    <Page title="New procurement request" intro="Describe the need. You can attach supporting documents after saving.">
      {message && <Alert kind="error">{message}</Alert>}
      <form onSubmit={submit} noValidate style={{ maxWidth: 640 }}>
        <Field label="Title" id="rTitle" error={errors.title}><input id="rTitle" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} style={inputStyle} /></Field>
        <Field label="Description" id="rDesc" error={errors.description}><textarea id="rDesc" rows={5} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} style={inputStyle} /></Field>
        <Field label="Category" id="rCat" error={errors.category}><input id="rCat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} style={inputStyle} /></Field>
        <Field label="Estimated budget" id="rBudget" error={errors.estimatedBudget}><input id="rBudget" inputMode="decimal" value={f.estimatedBudget} onChange={(e) => setF({ ...f, estimatedBudget: e.target.value })} style={inputStyle} /></Field>
        <Field label="Responsible broker (optional now)" id="rBroker"><BrokerSelect id="rBroker" value={f.brokerId} onChange={(brokerId) => setF({ ...f, brokerId })} /></Field>
        <Btn type="submit" kind="primary" disabled={busy}>Save request</Btn>
      </form>
    </Page>
  );
}

/** Request details with the actions the caller's role and the request's status allow. */
export function RequestDetailPage({ requestId }: { requestId: string }) {
  const me = useSession();
  const { state, reload } = useResource(() => api<{ request: RequestDto }>("GET", `/api/requests/${encodeURIComponent(requestId)}`), [requestId]);
  const [pending, setPending] = useState<RequestAction | null>(null);
  const [note, setNote] = useState("");
  const [brokerId, setBrokerId] = useState("");
  const [deadline, setDeadline] = useState("");
  const [requirements, setRequirements] = useState("");
  const [criteria, setCriteria] = useState("");
  const [edit, setEdit] = useState<RequestForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const done = (r: { ok: boolean; message: string }, after?: () => void) => { setBusy(false); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) { setPending(null); setNote(""); after?.(); reload(); } };
  const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  const run = (action: RequestAction) => {
    if (busy) return;
    const base = `/api/requests/${encodeURIComponent(requestId)}`;
    if (NOTE_REQUIRED.includes(action) && note.trim() === "") { setMessage({ kind: "error", text: "A note is required." }); return; }
    setBusy(true);
    if (action === "assign") { void api("POST", `${base}/assign-broker`, { brokerId }).then((r) => done(r)); return; }
    if (action === "convert") {
      if (deadline === "") { setBusy(false); setMessage({ kind: "error", text: "Choose the submission deadline." }); return; }
      void api<{ tenderId: string }>("POST", `${base}/convert`, { submissionDeadline: new Date(deadline).toISOString(), requirements: lines(requirements), evaluationCriteria: lines(criteria) }).then((r) => done(r));
      return;
    }
    if (action === "edit") return;
    void api("POST", `${base}/${ACTION_PATH[action]}`, note.trim() ? { note: note.trim() } : {}).then((r) => done(r));
  };
  const save = () => {
    if (!edit || busy) return;
    const p = requestProblems(edit);
    if (Object.keys(p).length > 0) { setMessage({ kind: "error", text: Object.values(p)[0] ?? "Check the fields." }); return; }
    setBusy(true);
    void api("PATCH", `/api/requests/${encodeURIComponent(requestId)}`, { title: edit.title.trim(), description: edit.description.trim(), category: edit.category.trim(), estimatedBudget: Number(edit.estimatedBudget) }).then((r) => done(r, () => setEdit(null)));
  };
  return (
    <Page title="Procurement request">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next={`/requests/${requestId}`} />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const r = state.data.request;
        const actions = requestActions(me?.roleName, me?.userId, r);
        return (
          <>
            <section style={card} aria-label="Request">
              <h2>{r.title}</h2>
              <p><StatusBadge status={r.status} /> · {r.category} · Budget {money(r.estimatedBudget)}</p>
              <p style={{ whiteSpace: "pre-wrap" }}>{r.description}</p>
              <p>Responsible broker: {r.brokerId ?? "not assigned yet"} · Created {when(r.createdAt)}</p>
              {r.decisionNote && <p><strong>Reviewer note:</strong> {r.decisionNote}</p>}
              {r.tenderId && <p>Converted to <Link href={`/tenders/${encodeURIComponent(r.tenderId)}`}>a Draft tender</Link>.</p>}
            </section>
            {message && <Alert kind={message.kind}>{message.text}</Alert>}
            {actions.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
                {actions.map((a) => <Btn key={a} kind={a === "reject" || a === "cancel" ? "danger" : a === "approve" || a === "submit" || a === "convert" ? "primary" : "default"} disabled={busy} onClick={() => { setMessage(null); if (a === "edit") setEdit({ title: r.title, description: r.description, category: r.category, estimatedBudget: String(r.estimatedBudget), brokerId: "" }); else setPending(a); }}>{ACTION_LABEL[a]}</Btn>)}
              </div>
            )}
            {edit && (
              <section style={card} aria-label="Edit request">
                <Field label="Title" id="eTitle"><input id="eTitle" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} style={inputStyle} /></Field>
                <Field label="Description" id="eDesc"><textarea id="eDesc" rows={4} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} style={inputStyle} /></Field>
                <Field label="Category" id="eCat"><input id="eCat" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} style={inputStyle} /></Field>
                <Field label="Estimated budget" id="eBud"><input id="eBud" value={edit.estimatedBudget} onChange={(e) => setEdit({ ...edit, estimatedBudget: e.target.value })} style={inputStyle} /></Field>
                <Btn kind="primary" disabled={busy} onClick={save}>Save changes</Btn> <Btn onClick={() => setEdit(null)}>Cancel</Btn>
              </section>
            )}
            {pending === "assign" && (
              <ConfirmDialog title="Assign the responsible broker" body="The broker reviews this request once it is submitted." confirmLabel="Assign" busy={busy} onCancel={() => setPending(null)} onConfirm={() => run("assign")}>
                <Field label="Broker" id="pBroker"><BrokerSelect id="pBroker" value={brokerId} onChange={setBrokerId} /></Field>
              </ConfirmDialog>
            )}
            {pending === "convert" && (
              <ConfirmDialog title="Create a Draft tender from this request" body="The tender starts as a Draft owned by you. Set the deadline and, optionally, the requirements and criteria (one per line)." confirmLabel="Create Draft tender" busy={busy} onCancel={() => setPending(null)} onConfirm={() => run("convert")}>
                <Field label="Submission deadline" id="cDeadline"><input id="cDeadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} style={inputStyle} /></Field>
                <Field label="Requirements" id="cReq"><textarea id="cReq" rows={3} value={requirements} onChange={(e) => setRequirements(e.target.value)} style={inputStyle} /></Field>
                <Field label="Evaluation criteria" id="cCrit"><textarea id="cCrit" rows={3} value={criteria} onChange={(e) => setCriteria(e.target.value)} style={inputStyle} /></Field>
              </ConfirmDialog>
            )}
            {pending !== null && pending !== "assign" && pending !== "convert" && pending !== "edit" && (
              <ConfirmDialog title={ACTION_LABEL[pending]} body={NOTE_REQUIRED.includes(pending) ? "Explain your decision. The note is saved with the request." : "Confirm this step."} confirmLabel={ACTION_LABEL[pending]} busy={busy} onCancel={() => setPending(null)} onConfirm={() => run(pending)}>
                {(NOTE_REQUIRED.includes(pending) || pending === "approve") && <Field label={NOTE_REQUIRED.includes(pending) ? "Note" : "Note (optional)"} id="pNote"><textarea id="pNote" rows={3} value={note} onChange={(e) => setNote(e.target.value)} style={inputStyle} /></Field>}
              </ConfirmDialog>
            )}
            <DocumentPanel entityType="request" entityId={r.requestId} embedded />
            <h3>History</h3>
            <Table caption="Request history" head={["When", "Step", "From", "To", "Note"]}>
              {r.history.map((h, i) => <tr key={i}><td style={td}>{when(h.at)}</td><td style={td}>{h.action}</td><td style={td}>{h.from ?? ""}</td><td style={td}>{h.to}</td><td style={td}>{h.note ?? ""}</td></tr>)}
            </Table>
          </>
        );
      })()}
    </Page>
  );
}
