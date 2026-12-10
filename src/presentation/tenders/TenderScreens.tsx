"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AwardedNotice } from "@/presentation/contracts/AwardReference";
import { DocumentPanel } from "@/presentation/documents/DocumentPanel";
import { api, qs } from "@/presentation/shell/apiClient";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, money, td, when } from "@/presentation/shell/ui";
import { ACTION_TEXT, actionsFor, emptyTenderForm, filterByText, formFromTender, isClosedTender, TENDER_STATUS_OPTIONS, tenderBody, tenderProblems, type TenderAction, type TenderDto, type TenderForm } from "./tenderView";

const PAGE = 20;
const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;
const Unavailable = () => <Alert kind="error">This is not available to you.</Alert>;

interface AssignmentRow { assignmentId: string; declaration: { hasConflict: boolean } | null; tender: { tenderId: string; title: string; status: string; submissionDeadline: string } }

/** Committee dashboard list (SRS 3.2/3.7): the member's own active assignments from /api/committee/assignments, with the declaration state and links to the committee and evaluation screens. */
function AssignedTendersList() {
  const { state } = useResource(() => api<{ assignments: AssignmentRow[] }>("GET", "/api/committee/assignments"), []);
  return (
    <Page title="Assigned tenders" intro="Tenders where you are an assigned evaluator.">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/tenders" />}
      {(state.kind === "forbidden" || state.kind === "error") && <Alert kind="error">Your assignments are not available{state.kind === "error" ? `: ${state.message}` : "."}</Alert>}
      {state.kind === "ready" && (state.data.assignments.length === 0 ? <p>You have not been assigned to any tender.</p> : (
        <Table caption="Assigned tenders" head={["Tender", "Status", "Deadline", "Declaration", ""]}>
          {state.data.assignments.map((a) => (
            <tr key={a.assignmentId}>
              <td style={td}><Link href={`/tenders/${encodeURIComponent(a.tender.tenderId)}`}>{a.tender.title}</Link></td>
              <td style={td}><StatusBadge status={a.tender.status} /></td>
              <td style={td}>{when(a.tender.submissionDeadline)}</td>
              <td style={td}>{a.declaration ? (a.declaration.hasConflict ? "Conflict declared" : "Declared, no conflict") : "Required before evaluating"}</td>
              <td style={td}><Link href={`/tenders/${encodeURIComponent(a.tender.tenderId)}/committee`}>Committee</Link> · <Link href={`/tenders/${encodeURIComponent(a.tender.tenderId)}/evaluation`}>Evaluate</Link></td>
            </tr>
          ))}
        </Table>
      ))}
    </Page>
  );
}

/** Tender List / Management (SRS 3.2): Committee members get their assignment list; everyone else the server-filtered tender list. */
export function TenderListPage() {
  const me = useSession();
  if (me === undefined) return <Page title="Tenders"><Loading>Loading…</Loading></Page>;
  return me?.roleName === "Evaluation Committee" ? <AssignedTendersList /> : <GeneralTenderList />;
}

/** The server returns only the tenders the caller may see (Suppliers: published; Brokers: their own; Administrator: all). */
function GeneralTenderList() {
  const me = useSession();
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [text, setText] = useState("");
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<{ tenders: TenderDto[]; limit: number; skip: number }>("GET", `/api/tenders${qs({ status, category: category.trim(), limit: PAGE, skip })}`), [status, category, skip]);
  const title = me?.roleName === "Supplier" ? "Open tenders" : me?.roleName === "Evaluation Committee" ? "Assigned tenders" : "Tenders";
  return (
    <Page title={title} intro="Filters run on the server; the text box narrows the rows on this page." actions={me?.roleName === "Procurement Broker" ? <Link href="/tenders/new"><Btn kind="primary">Create tender</Btn></Link> : undefined}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <Field label="Status" id="status"><select id="status" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{TENDER_STATUS_OPTIONS.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Category" id="category"><input id="category" value={category} onChange={(e) => { setCategory(e.target.value); setSkip(0); }} style={inputStyle} /></Field>
        <Field label="Search this page" id="search"><input id="search" type="search" value={text} onChange={(e) => setText(e.target.value)} style={inputStyle} /></Field>
      </div>
      {state.kind === "loading" && <Loading>Loading tenders…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/tenders" />}
      {state.kind === "forbidden" && <Unavailable />}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = filterByText(state.data.tenders, text);
        if (rows.length === 0) return <Empty>No tenders match.</Empty>;
        const open = rows.filter((t) => !isClosedTender(t.status));
        const closed = rows.filter((t) => isClosedTender(t.status));
        const section = (heading: string, list: TenderDto[]) => list.length === 0 ? null : (
          <>
            <h2 style={{ fontSize: "1.1rem" }}>{heading}</h2>
            <Table caption={heading} head={["Title", "Category", "Budget", "Deadline", "Status"]}>
              {list.map((t) => (
                <tr key={t.tenderId}>
                  <td style={td}><Link href={`/tenders/${encodeURIComponent(t.tenderId)}`}>{t.title}</Link></td>
                  <td style={td}>{t.category}</td><td style={td}>{money(t.estimatedBudget)}</td><td style={td}>{when(t.submissionDeadline)}</td><td style={td}><StatusBadge status={t.status} /></td>
                </tr>
              ))}
            </Table>
          </>
        );
        return <>{section("Open tenders", open)}{section("Completed / closed tenders", closed)}<Pager skip={skip} limit={PAGE} count={state.data.tenders.length} onSkip={setSkip} /></>;
      })()}
    </Page>
  );
}

function TenderFormFields({ f, setF, errors }: { f: TenderForm; setF: (f: TenderForm) => void; errors: ReturnType<typeof tenderProblems> }) {
  const set = (k: keyof TenderForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <Field label="Title" id="title" required error={errors.title}><input id="title" value={f.title} onChange={set("title")} style={inputStyle} /></Field>
      <Field label="Description" id="description" required error={errors.description}><textarea id="description" rows={5} value={f.description} onChange={set("description")} style={inputStyle} /></Field>
      <Field label="Category" id="category" error={errors.category}><input id="category" value={f.category} onChange={set("category")} style={inputStyle} /></Field>
      <Field label="Estimated budget" id="estimatedBudget" required error={errors.estimatedBudget}><input id="estimatedBudget" inputMode="decimal" value={f.estimatedBudget} onChange={set("estimatedBudget")} style={inputStyle} /></Field>
      <Field label="Submission deadline (your local time)" id="submissionDeadline" required error={errors.submissionDeadline}><input id="submissionDeadline" type="datetime-local" value={f.submissionDeadline} onChange={set("submissionDeadline")} style={inputStyle} /></Field>
      <Field label="Requirements" id="requirements" hint="One per line."><textarea id="requirements" rows={4} value={f.requirements} onChange={set("requirements")} style={inputStyle} /></Field>
      <Field label="Evaluation criteria" id="evaluationCriteria" hint="One per line. At least one is required before the tender can be published."><textarea id="evaluationCriteria" rows={4} value={f.evaluationCriteria} onChange={set("evaluationCriteria")} style={inputStyle} /></Field>
    </>
  );
}

/** Create / Edit Tender (SRS Figure 26). Create saves a Draft; publishing is a separate, confirmed action on the detail page. */
export function TenderFormPage({ tenderId }: { tenderId?: string }) {
  const editing = tenderId !== undefined;
  const [f, setF] = useState<TenderForm>(emptyTenderForm);
  const [loaded, setLoaded] = useState(!editing);
  const [errors, setErrors] = useState<ReturnType<typeof tenderProblems>>({});
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { state } = useResource(() => (editing ? api<{ tender: TenderDto }>("GET", `/api/tenders/${encodeURIComponent(tenderId)}`) : Promise.resolve({ ok: true as const, data: null as never, message: "" })), [tenderId]);
  if (state.kind === "ready" && editing && !loaded) { setF(formFromTender((state.data as { tender: TenderDto }).tender)); setLoaded(true); }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = tenderProblems(f); setErrors(p); setMessage(null);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api<{ tender: TenderDto }>(editing ? "PATCH" : "POST", editing ? `/api/tenders/${encodeURIComponent(tenderId)}` : "/api/tenders", tenderBody(f)).then((r) => {
      setBusy(false);
      if (r.ok) window.location.replace(`/tenders/${encodeURIComponent(r.data.tender.tenderId)}`);
      else setMessage({ kind: "error", text: r.message });
    });
  };
  return (
    <Page title={editing ? "Edit tender" : "Create tender"} intro="Only drafts can be edited. Publish from the tender page when it is ready.">
      {state.kind === "signedOut" && <SignedOut next={editing ? `/tenders/${tenderId}/edit` : "/tenders/new"} />}
      {state.kind === "forbidden" && <Unavailable />}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "loading" && editing && <Loading>Loading…</Loading>}
      {(state.kind === "ready" || !editing) && state.kind !== "signedOut" && (
        <form onSubmit={submit} noValidate style={{ maxWidth: 640 }}>
          <TenderFormFields f={f} setF={setF} errors={errors} />
          {message && <Alert kind={message.kind}>{message.text}</Alert>}
          <div style={{ display: "flex", gap: 8 }}><Btn type="submit" kind="primary" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Save draft"}</Btn><Link href={editing ? `/tenders/${tenderId}` : "/tenders"}><Btn>Cancel</Btn></Link></div>
        </form>
      )}
    </Page>
  );
}

/** Tender Details (SRS 3.2): information, lifecycle actions for those who manage it, bid entry for Suppliers, links to evaluation / AI / committee, and documents. */
export function TenderDetailPage({ tenderId }: { tenderId: string }) {
  const me = useSession();
  const { state, reload } = useResource(() => api<{ tender: TenderDto }>("GET", `/api/tenders/${encodeURIComponent(tenderId)}`), [tenderId]);
  const [pending, setPending] = useState<TenderAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const canManage = me?.roleName === "Procurement Broker" || me?.roleName === "Administrator";
  const run = (action: Exclude<TenderAction, "edit">) => {
    if (busy) return;
    setBusy(true);
    const path = `/api/tenders/${encodeURIComponent(tenderId)}`;
    void (action === "delete" ? api("DELETE", path) : api("POST", `${path}/${action}`, {})).then((r) => {
      setBusy(false); setPending(null);
      if (!r.ok) { setMessage({ kind: "error", text: r.message }); return; }
      if (action === "delete") { window.location.replace("/tenders"); return; }
      setMessage({ kind: "success", text: r.message }); reload();
    });
  };
  return (
    <Page title="Tender details">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next={`/tenders/${tenderId}`} />}
      {state.kind === "forbidden" && <Unavailable />}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const t = state.data.tender;
        const actions = actionsFor(t.status, canManage);
        const link = (href: string, label: string) => <a key={href} href={href} style={{ border: "1px solid #d1d5db", borderRadius: 6, padding: "6px 12px", textDecoration: "none" }}>{label}</a>;
        return (
          <>
            <section style={card} aria-label="Tender information">
              <h2 style={{ marginTop: 0 }}>{t.title} <StatusBadge status={t.status} /></h2>
              <p style={{ whiteSpace: "pre-wrap" }}>{t.description}</p>
              <dl className="facts">
                <dt>Category</dt><dd>{t.category}</dd><dt>Estimated budget</dt><dd>{money(t.estimatedBudget)}</dd>
                <dt>Published</dt><dd>{when(t.publicationDate) || "Not yet"}</dd><dt>Submission deadline</dt><dd>{when(t.submissionDeadline)}</dd>
              </dl>
              {t.requirements.length > 0 && <><h3>Requirements</h3><ul>{t.requirements.map((r, i) => <li key={i}>{r}</li>)}</ul></>}
              {t.evaluationCriteria.length > 0 && <><h3>Evaluation criteria</h3><ul>{t.evaluationCriteria.map((r, i) => <li key={i}>{r}</li>)}</ul></>}
            </section>
            {message && <Alert kind={message.kind}>{message.text}</Alert>}
            {me !== undefined && me !== null && me.roleName !== "Supplier" && <TenderOutcomePanel tenderId={t.tenderId} tenderStatus={t.status} canAssign={me.roleName === "Administrator"} onDone={reload} />}
            <nav aria-label="Tender actions" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
              {me?.roleName === "Supplier" && t.openForSubmissions && link(`/tenders/${encodeURIComponent(t.tenderId)}/bid`, "Submit a bid")}
              {actions.includes("edit") && link(`/tenders/${encodeURIComponent(t.tenderId)}/edit`, "Edit")}
              {actions.filter((a): a is Exclude<TenderAction, "edit"> => a !== "edit").map((a) => <Btn key={a} kind={a === "publish" ? "primary" : "danger"} onClick={() => setPending(a)} disabled={busy}>{ACTION_TEXT[a].label}</Btn>)}
              {me !== undefined && me !== null && me.roleName !== "Supplier" && t.status !== "Draft" && link(`/tenders/${encodeURIComponent(t.tenderId)}/evaluation`, "Evaluation")}
              {canManage && link(`/tenders/${encodeURIComponent(t.tenderId)}/committee`, "Committee")}
              {me !== undefined && me !== null && me.roleName !== "Supplier" && t.status !== "Draft" && link(`/tenders/${encodeURIComponent(t.tenderId)}/analysis`, "AI analysis")}
              {canManage && link(`/tenders/${encodeURIComponent(t.tenderId)}/bids`, "Bids")}
              {link(`/assistant?tenderId=${encodeURIComponent(t.tenderId)}`, "Ask the AI assistant")}
            </nav>
            {pending !== null && <ConfirmDialog title={ACTION_TEXT[pending === "edit" ? "publish" : pending].label} body={ACTION_TEXT[pending === "edit" ? "publish" : pending].confirm} confirmLabel={ACTION_TEXT[pending === "edit" ? "publish" : pending].label} busy={busy} onCancel={() => setPending(null)} onConfirm={() => run(pending === "edit" ? "publish" : pending)} />}
            <DocumentPanel entityType="tender" entityId={t.tenderId} embedded />
          </>
        );
      })()}
    </Page>
  );
}

/** Shows award/evaluation outcome for this tender (committee finished -> award prepared). */
function TenderOutcomePanel({ tenderId, canAssign, onDone }: { tenderId: string; tenderStatus: string; canAssign: boolean; onDone: () => void }) {
  const awards = useResource<{ awards: Array<{ awardId: string; status: string; evaluationReportId?: string }> }>(() => api("GET", `/api/awards?tenderId=${encodeURIComponent(tenderId)}&limit=1`), [tenderId]);
  const report = useResource<{ report?: { reportId?: string } }>(() => api("GET", `/api/tenders/${encodeURIComponent(tenderId)}/evaluation-report`), [tenderId]);
  const progress = useResource<{ collectiveReady?: boolean; reportSubmitted?: boolean }>(() => api("GET", `/api/tenders/${encodeURIComponent(tenderId)}/committee-progress`), [tenderId]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const first = awards.state.kind === "ready" ? awards.state.data.awards[0] : undefined;
  const hasReport =
    report.state.kind === "ready" &&
    report.state.data.report?.reportId !== undefined;
  const ready = progress.state.kind === "ready" && progress.state.data.collectiveReady === true;
  const reportSubmitted = (progress.state.kind === "ready" && progress.state.data.reportSubmitted === true) || hasReport;
  const finalize = () => {
    if (busy) return;
    setBusy(true); setMsg(null);
    void api("POST", `/api/tenders/${encodeURIComponent(tenderId)}/finalize-evaluation`, {}).then((r) => {
      setBusy(false);
      setMsg({ kind: r.ok ? "success" : "error", text: r.message });
      if (r.ok) { awards.reload(); report.reload(); progress.reload(); onDone(); }
    });
  };
  if (awards.state.kind === "loading" || report.state.kind === "loading" || progress.state.kind === "loading") return <p><small>Checking evaluation/award status...</small></p>;
  if (first === undefined) {
    if (reportSubmitted) return <Alert kind="error">Committee evaluation report is submitted, but no award recommendation was found. Restart the server and refresh.</Alert>;
    if (!ready) return null;
    return (
      <section style={{ ...card, marginTop: 12 }} aria-label="Evaluation finished">
        <h3 style={{ marginTop: 0 }}>Committee evaluation finished</h3>
        <p>All assigned committee members have submitted their evaluations. Confirm to make the evaluation official and move this tender to the award approval stage.</p>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        {canAssign ? <Btn kind="primary" disabled={busy} onClick={finalize}>{busy ? "Finalizing..." : "Tender evaluated - move to approval"}</Btn> : <Alert kind="info">Waiting for admin to confirm evaluation and move to approval stage.</Alert>}
      </section>
    );
  }
  return (
    <div style={{ marginTop: 12 }}>
      {first.status === "Approved" ? <AwardedNotice awardId={first.awardId} /> : <Alert kind={first.status === "PendingApproval" ? "info" : "error"}>Committee result finished (evaluation report submitted). Award is <strong>{first.status}</strong>. <Link href={`/awards/${encodeURIComponent(first.awardId)}`}>Open award</Link></Alert>}
      {canAssign && first.status !== "Approved" && <AssignAwardApproverInline tenderId={tenderId} />}
    </div>
  );
}
function AssignAwardApproverInline({ tenderId }: { tenderId: string }) {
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
    <form onSubmit={submit} noValidate style={{ ...card, marginTop: 10, maxWidth: 520 }} aria-label="Assign approval broker">
      <h3 style={{ marginTop: 0 }}>Assign approval broker</h3>
      <p><small>Committee result is finished. Assign the broker who should approve/reject this award.</small></p>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Field label="Broker email" id={`approverEmail-${tenderId}`}><input id={`approverEmail-${tenderId}`} type="email" value={userEmail} onChange={(e) => setUserEmail(e.target.value)} style={inputStyle} /></Field>
      <Btn type="submit" kind="primary" disabled={busy}>Assign broker</Btn>
    </form>
  );
}
