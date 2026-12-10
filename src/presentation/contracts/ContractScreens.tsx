"use client";
import Link from "next/link";
import { Fragment, useState, type FormEvent } from "react";
import { uploadDocument } from "@/presentation/documents/documentsClient";
import { DocumentPanel } from "@/presentation/documents/DocumentPanel";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, money, td } from "@/presentation/shell/ui";
import { AwardReferencePanel, useAwardFacts } from "./AwardReference";
import { AmendmentsPanel, PerformancePanel } from "./ContractAdminPanels";
import { CONTRACT_ACTION_TEXT, contractActions, contractProblems, isClosedContract, milestoneActions, milestoneProblems, type ContractAction, type ContractDto, type ContractForm, type MilestoneAction, type MilestoneDto, type MilestoneForm } from "./contractView";

const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;
const STATUSES = ["Draft", "Active", "Completed", "Terminated", "Suspended"];

/** Contract Management list (SRS 3.2): the server returns only the caller's contracts (Broker: own tenders; Supplier: own, non-draft). */
/** Completed milestones are fixed for everyone; a Supplier can attach files only while the milestone is In Progress and no deliverable has been submitted yet. Staff cannot attach while a Supplier is delivering (server rules apply too). */
function milestoneDocumentsReadOnly(role: string | undefined, x: MilestoneDto): boolean {
  if (x.status === "Completed") return true;
  if (role === "Supplier") return x.status !== "In Progress" || x.deliverableSubmittedAt !== null;
  return false;
}

export function ContractListPage() {
  const [status, setStatus] = useState("");
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<unknown>("GET", `/api/contracts${qs({ status, limit: 20, skip })}`), [status, skip]);
  return (
    <Page title="Contracts" intro="Contracts and their status.">
      <Field label="Status" id="cs"><select id="cs" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field>
      {state.kind === "loading" && <Loading>Loading contracts…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/contracts" />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<ContractDto>(state.data, "contracts");
        if (rows.length === 0) return <Empty>No contracts to show.</Empty>;
        const open = rows.filter((c) => !isClosedContract(c.status));
        const closed = rows.filter((c) => isClosedContract(c.status));
        const section = (heading: string, list: ContractDto[]) => list.length === 0 ? null : (
          <>
            <h2 style={{ fontSize: "1.1rem" }}>{heading}</h2>
            <Table caption={heading} head={["Reference", "Title", "Amount", "Period", "Status"]}>{list.map((c) => <tr key={c.contractId}><td style={td}><Link href={`/contracts/${encodeURIComponent(c.contractId)}`}>{c.contractReference}</Link></td><td style={td}>{c.contractTitle}</td><td style={td}>{money(c.contractAmount)}</td><td style={td}>{c.startDate.slice(0, 10)} – {c.endDate.slice(0, 10)}</td><td style={td}><StatusBadge status={c.status} /></td></tr>)}</Table>
          </>
        );
        return <>{section("Open contracts", open)}{section("Completed / closed contracts", closed)}<Pager skip={skip} limit={20} count={rows.length} onSkip={setSkip} /></>;
      })()}
    </Page>
  );
}

const MS_TEXT: Record<MilestoneAction, string> = { start: "Start work", "submit-deliverable": "Submit deliverable", verify: "Verify", approve: "Approve", reject: "Reject" };

/** Contract details: terms, lifecycle actions (confirmed), milestones with their progress steps, documents. */
export function ContractDetailPage({ contractId }: { contractId: string }) {
  const me = useSession();
  const base = `/api/contracts/${encodeURIComponent(contractId)}`;
  const c = useResource(() => api<{ contract: ContractDto }>("GET", base), [contractId]);
  const m = useResource(() => api<unknown>("GET", `${base}/milestones`), [contractId]);
  const [pending, setPending] = useState<ContractAction | null>(null);
  const [reason, setReason] = useState("");
  const [ms, setMs] = useState<{ id: string; action: MilestoneAction } | null>(null);
  const [notes, setNotes] = useState("");
  const [evidence, setEvidence] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [f, setF] = useState<MilestoneForm>({ milestoneName: "", description: "", dueDate: "", paymentAmount: "" });
  const [errors, setErrors] = useState<ReturnType<typeof milestoneProblems>>({});
  const staff = me?.roleName === "Procurement Broker" || me?.roleName === "Administrator";
  const done = (r: { ok: boolean; message: string }) => { setBusy(false); setPending(null); setMs(null); setReason(""); setNotes(""); setEvidence(""); setFiles([]); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) { c.reload(); m.reload(); } };
  const changeStatus = (action: ContractAction) => { if (busy) return; setBusy(true); void api("POST", `${base}/status`, { action, ...(reason.trim() ? { reason: reason.trim() } : {}) }).then(done); };
  const evidenceLines = evidence.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const needsNotes = ms?.action === "verify" || ms?.action === "reject";
  const needsEvidence = ms?.action === "submit-deliverable";
  const progress = () => {
    if (busy || !ms) return;
    if (needsEvidence && evidenceLines.length === 0 && files.length === 0) { setMessage({ kind: "error", text: "Attach at least one delivery document, or list an evidence reference (for example a delivery note number)." }); return; }
    if (needsNotes && notes.trim() === "") { setMessage({ kind: "error", text: "Notes are required for this step." }); return; }
    setBusy(true);
    void (async () => {
      const uploaded: string[] = [];
      if (needsEvidence) {
        for (const file of files) {
          const up = await uploadDocument({ entityType: "milestone", entityId: ms.id, category: "delivery_evidence", file, description: "Delivery evidence" });
          if (!up.ok) { setBusy(false); setMessage({ kind: "error", text: `Could not upload ${file.name}: ${up.message}. Nothing was submitted.` }); return; }
          uploaded.push(file.name);
        }
      }
      const references = [...uploaded, ...evidenceLines];
      return api("POST", `${base}/milestones/${encodeURIComponent(ms.id)}/progress`, { action: ms.action, ...(notes.trim() ? { notes: notes.trim() } : {}), ...(needsEvidence ? { evidenceReferences: references } : {}) }).then(done);
    })();
  };  const addMilestone = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = milestoneProblems(f); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST", `${base}/milestones`, { milestoneName: f.milestoneName.trim(), description: f.description.trim(), dueDate: f.dueDate, paymentAmount: Number(f.paymentAmount) }).then((r) => { done(r); if (r.ok) setF({ milestoneName: "", description: "", dueDate: "", paymentAmount: "" }); });
  };
  return (
    <Page title="Contract details">
      {c.state.kind === "loading" && <Loading>Loading…</Loading>}
      {c.state.kind === "signedOut" && <SignedOut next={`/contracts/${contractId}`} />}
      {c.state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {c.state.kind === "error" && <Alert kind="error">{c.state.message}</Alert>}
      {c.state.kind === "ready" && (() => {
        const k = c.state.data.contract;
        const actions = staff ? contractActions(k.status) : [];
        return (
          <>
            <section style={card} aria-label="Contract">
              <h2 style={{ marginTop: 0 }}>{k.contractTitle} <StatusBadge status={k.status} /></h2>
              <p>{k.contractReference} · <Link href={`/tenders/${encodeURIComponent(k.tenderId)}`}>Tender</Link> · <a href={`${base}/pdf`} download>Download contract (PDF)</a></p>
              <p style={{ whiteSpace: "pre-wrap" }}>{k.contractDescription}</p>
              <dl className="facts"><dt>Amount</dt><dd>{money(k.contractAmount)}{k.amendmentCount > 0 ? ` (original ${money(k.originalContractAmount)}, ${k.amendmentCount} amendment(s))` : ""}</dd><dt>Period</dt><dd>{k.startDate.slice(0, 10)} – {k.endDate.slice(0, 10)}</dd></dl>
              <details><summary>Terms and conditions</summary><p style={{ whiteSpace: "pre-wrap" }}>{k.termsAndConditions}</p></details>
            </section>
            {message && <Alert kind={message.kind}>{message.text}</Alert>}
            {actions.length > 0 && <div style={{ display: "flex", gap: 8, margin: "12px 0" }}>{actions.map((a) => <Btn key={a} kind={a === "terminate" ? "danger" : "default"} onClick={() => setPending(a)} disabled={busy}>{CONTRACT_ACTION_TEXT[a].label}</Btn>)}</div>}
            {pending && (
              <ConfirmDialog title={`${CONTRACT_ACTION_TEXT[pending].label} this contract?`} body={CONTRACT_ACTION_TEXT[pending].confirm} confirmLabel={CONTRACT_ACTION_TEXT[pending].label} busy={busy} onCancel={() => setPending(null)} onConfirm={() => changeStatus(pending)}>
                {CONTRACT_ACTION_TEXT[pending].needsReason && <Field label="Reason" id="reason"><textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={inputStyle} /></Field>}
              </ConfirmDialog>
            )}
            <h2>Milestones</h2>
            {m.state.kind === "loading" && <Loading>Loading milestones…</Loading>}
            {m.state.kind === "ready" && (() => {
              const rows = listOf<MilestoneDto>(m.state.data, "milestones");
              return rows.length === 0 ? <Empty>No milestones yet.</Empty> : (
                <Table caption="Milestones" head={["Milestone", "Due", "Payment", "Status", "Actions"]}>
                  {rows.map((x) => (
                    <Fragment key={x.milestoneId}>
                      <tr>
                        <td style={td}>{x.milestoneName}<br /><small>{x.description}</small></td><td style={td}>{x.dueDate.slice(0, 10)}</td><td style={td}>{money(x.paymentAmount)}</td><td style={td}><StatusBadge status={x.status} /></td>
                        <td style={td}>{milestoneActions(x.status, me?.roleName === "Supplier" ? "supplier" : staff ? "staff" : "supplier").filter(() => me !== null && me !== undefined && me.roleName !== "Evaluation Committee").map((a) => <Btn key={a} onClick={() => setMs({ id: x.milestoneId, action: a })} disabled={busy}>{MS_TEXT[a]}</Btn>)}</td>
                      </tr>
                      <tr><td colSpan={5} style={td}>
                        <details>
                          <summary>Deliverable & documents</summary>
                          <div style={{ display: "grid", gap: 4, margin: "8px 0" }}>
                            <div><strong>Submitted:</strong> {x.deliverableSubmittedAt ? `${x.deliverableSubmittedAt.slice(0, 19).replace("T", " ")}${x.deliverableSubmittedBy ? ` by ${x.deliverableSubmittedBy}` : ""}` : "Not submitted"}</div>
                            {x.evidenceReferences && x.evidenceReferences.length > 0 && <div><strong>Evidence references:</strong><ul style={{ margin: "4px 0 0 18px" }}>{x.evidenceReferences.map((r, i) => <li key={i}>{r}</li>)}</ul></div>}
                            {x.verificationNotes && <div><strong>Verification notes:</strong> <span style={{ whiteSpace: "pre-wrap" }}>{x.verificationNotes}</span></div>}
                            {x.history && x.history.length > 0 && <details><summary>History</summary><ul style={{ margin: "4px 0 0 18px" }}>{x.history.map((h, i) => <li key={i}><small>{h.at.slice(0, 19).replace("T", " ")} - {h.action}{h.note ? `: ${h.note}` : ""}</small></li>)}</ul></details>}
                          </div>
                          <DocumentPanel entityType="milestone" entityId={x.milestoneId} embedded readOnly={milestoneDocumentsReadOnly(me?.roleName, x)} />
                        </details>
                      </td></tr>
                    </Fragment>
                  ))}
                </Table>
              );
            })()}
            {ms && (
              <ConfirmDialog title={MS_TEXT[ms.action]} body="This records the step on the milestone." confirmLabel={MS_TEXT[ms.action]} busy={busy} onCancel={() => setMs(null)} onConfirm={progress}>
                {needsEvidence && <Field label="Delivery documents (PDF, DOCX, XLSX, CSV, JPG, PNG)" id="evidenceFiles"><input id="evidenceFiles" type="file" multiple accept=".pdf,.docx,.xlsx,.csv,.jpg,.jpeg,.png" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} /></Field>}
                {needsEvidence && <Field label="Other evidence references (one per line, optional when files are attached)" id="evidence"><textarea id="evidence" rows={3} value={evidence} onChange={(e) => setEvidence(e.target.value)} style={inputStyle} /></Field>}
                <Field label={needsNotes ? "Notes (required)" : "Notes (optional)"} id="notes"><textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} style={inputStyle} /></Field>
              </ConfirmDialog>
            )}
            {staff && ["Draft", "Active", "Suspended"].includes(k.status) && (
              <form onSubmit={addMilestone} noValidate style={{ maxWidth: 520, marginTop: 16 }}>
                <h3>Add a milestone</h3>
                <Field label="Name" id="msName" required error={errors.milestoneName}><input id="msName" value={f.milestoneName} onChange={(e) => setF({ ...f, milestoneName: e.target.value })} style={inputStyle} /></Field>
                <Field label="Description" id="msDesc" required error={errors.description}><textarea id="msDesc" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} style={inputStyle} /></Field>
                <Field label="Due date" id="msDue" required error={errors.dueDate}><input id="msDue" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} style={inputStyle} /></Field>
                <Field label="Payment amount" id="msPay" required error={errors.paymentAmount}><input id="msPay" inputMode="decimal" value={f.paymentAmount} onChange={(e) => setF({ ...f, paymentAmount: e.target.value })} style={inputStyle} /></Field>
                <Btn type="submit" disabled={busy}>Add milestone</Btn>
              </form>
            )}
            {me?.roleName !== "Evaluation Committee" && <AmendmentsPanel contractId={k.contractId} staff={staff} editable={["Active", "Suspended"].includes(k.status)} onChanged={c.reload} />}
            {staff && <PerformancePanel contractId={k.contractId} staff={staff} />}
            <DocumentPanel entityType="contract" entityId={k.contractId} embedded readOnly={me?.roleName === "Supplier"} />
          </>
        );
      })()}
    </Page>
  );
}

/** Create a contract from an approved award (SRS Figure 30). Only the award id and the terms are sent; tender, supplier and bid come from the stored award.
 *  The award details sit beside the form so the contract can be written without switching pages; the title, description, amount and a starter
 *  terms text are pre-filled from them and can be edited. */
export function ContractCreatePage({ awardId }: { awardId: string }) {
  const [f, setF] = useState<ContractForm>({ awardId, contractTitle: "", contractDescription: "", contractAmount: "", startDate: "", endDate: "", termsAndConditions: "" });
  const [errors, setErrors] = useState<ReturnType<typeof contractProblems>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prefilled, setPrefilled] = useState(false);
  const facts = useAwardFacts(awardId);
  if (facts.state.kind === "ready" && !prefilled) {
    const { tender, bid, supplier } = facts.state.data;
    setPrefilled(true);
    setF((cur) => ({
      ...cur,
      contractTitle: cur.contractTitle || (tender ? `Contract for ${tender.title}` : ""),
      contractDescription: cur.contractDescription || (tender?.description ?? ""),
      contractAmount: cur.contractAmount || (bid ? String(bid.financialProposal) : ""),
      termsAndConditions: cur.termsAndConditions || startingTerms(tender?.requirements ?? [], supplier?.companyName ?? "the Supplier"),
    }));
  }
  const set = (k: keyof ContractForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = contractProblems(f); setErrors(p); setMessage(null);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api<{ contract: ContractDto }>("POST", "/api/contracts", { awardId, contractTitle: f.contractTitle.trim(), contractDescription: f.contractDescription.trim(), contractAmount: Number(f.contractAmount), startDate: f.startDate, endDate: f.endDate, termsAndConditions: f.termsAndConditions.trim() }).then((r) => {
      if (r.ok) window.location.replace(`/contracts/${encodeURIComponent(r.data.contract.contractId)}`);
      else { setBusy(false); setMessage(r.message); }
    });
  };
  return (
    <Page title="Create contract" intro="The contract is created as a Draft from the approved award. The award details are on the right while you write.">
      <div className="split">
        <form onSubmit={submit} noValidate>
          <Field label="Title" id="contractTitle" required error={errors.contractTitle}><input id="contractTitle" value={f.contractTitle} onChange={set("contractTitle")} style={inputStyle} /></Field>
          <Field label="Description" id="contractDescription" required error={errors.contractDescription}><textarea id="contractDescription" rows={4} value={f.contractDescription} onChange={set("contractDescription")} style={inputStyle} /></Field>
          <Field label="Contract amount" id="contractAmount" required error={errors.contractAmount} hint="Pre-filled with the winning offer. Change it only if the award terms allow."><input id="contractAmount" inputMode="decimal" value={f.contractAmount} onChange={set("contractAmount")} style={inputStyle} /></Field>
          <Field label="Start date" id="startDate" required error={errors.startDate}><input id="startDate" type="date" value={f.startDate} onChange={set("startDate")} style={inputStyle} /></Field>
          <Field label="End date" id="endDate" required error={errors.endDate}><input id="endDate" type="date" value={f.endDate} onChange={set("endDate")} style={inputStyle} /></Field>
          <Field label="Terms and conditions" id="termsAndConditions" required error={errors.termsAndConditions} hint="A starter text was added from the tender requirements. Edit it."><textarea id="termsAndConditions" rows={12} value={f.termsAndConditions} onChange={set("termsAndConditions")} style={inputStyle} /></Field>
          {message && <Alert kind="error">{message}</Alert>}
          <Btn type="submit" kind="primary" disabled={busy}>{busy ? "Creating…" : "Create contract"}</Btn>
        </form>
        <AwardReferencePanel awardId={awardId} />
      </div>
    </Page>
  );
}

/** A plain starting point for the terms. It states nothing the tender did not already require; the person writing the contract owns the final text. */
export function startingTerms(requirements: string[], supplierName: string): string {
  const lines = ["1. Parties and scope", `This contract is between the contracting organisation and ${supplierName} for the goods, works or services described above.`, "", "2. Requirements the Supplier must meet"];
  if (requirements.length === 0) lines.push("As stated in the tender documents.");
  else requirements.forEach((r, i) => lines.push(`2.${i + 1} ${r}`));
  lines.push("", "3. Payment", "Payment follows the milestones agreed in this contract, after the deliverable is verified and approved.", "", "4. Changes and termination", "Changes are made only through a recorded amendment. Either party may be released from the contract only as the law and this contract allow.");
  return lines.join("\n");
}
