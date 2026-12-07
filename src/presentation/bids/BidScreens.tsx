"use client";
import { PriceInsightsPanel } from "@/presentation/insights/InsightsScreens";
import { ComplianceMatrixPanel } from "./ComplianceMatrixPanel";
import { MyBidStatusPanel, MyBidsPage } from "./MyBids";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { DocumentPanel } from "@/presentation/documents/DocumentPanel";
import { uploadDocument } from "@/presentation/documents/documentsClient";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, money, td, when } from "@/presentation/shell/ui";
import { bidBody, bidProblems, canChangeBid, type BidDto, type BidForm } from "./bidView";

const PAGE = 20;
const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;

/** Bid Submission (SRS Figure 27): proposal + amount; documents are added on the bid page afterwards through the secure document upload. */
export function BidSubmitPage({ tenderId }: { tenderId: string }) {
  const [f, setF] = useState<BidForm>({ technicalProposal: "", financialProposal: "" });
  const [errors, setErrors] = useState<ReturnType<typeof bidProblems>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [failed, setFailed] = useState<{ bidId: string; names: string[] } | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = bidProblems(f); setErrors(p); setMessage(null);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api<{ bid: BidDto }>("POST", "/api/bids", { tenderId, ...bidBody(f) }).then(async (r) => {
      if (!r.ok) { setBusy(false); setMessage(r.message); return; }
      const bidId = r.data.bid.bidId;
      // The bid exists now; each file is then stored through the secure document upload (type, size and content are checked by the server).
      const names: string[] = [];
      for (const file of files) { const up = await uploadDocument({ entityType: "bid", entityId: bidId, category: "attachment", file, description: "" }); if (!up.ok) names.push(`${file.name} (${up.message})`); }
      if (names.length === 0) window.location.replace(`/bids/${encodeURIComponent(bidId)}`);
      else { setBusy(false); setFailed({ bidId, names }); }
    });
  };
  return (
    <Page title="Submit a bid" intro="Your financial proposal is sealed until the tender is closed. You can attach supporting documents below; you can also add or replace them on your bid page until the deadline.">
      <p><Link href={`/tenders/${encodeURIComponent(tenderId)}`}>Back to the tender</Link></p>
      <form onSubmit={submit} noValidate style={{ maxWidth: 640 }}>
        <Field label="Technical proposal" id="technicalProposal" required error={errors.technicalProposal}><textarea id="technicalProposal" rows={8} value={f.technicalProposal} onChange={(e) => setF({ ...f, technicalProposal: e.target.value })} style={inputStyle} /></Field>
        <Field label="Financial proposal (amount)" id="financialProposal" required error={errors.financialProposal}><input id="financialProposal" inputMode="decimal" value={f.financialProposal} onChange={(e) => setF({ ...f, financialProposal: e.target.value })} style={inputStyle} /></Field>
        <Field label="Supporting documents (optional)" id="bidFiles" hint="PDF, Word, Excel, CSV, JPG or PNG. The evaluation committee will be able to read them once the tender closes. Not shown to other suppliers.">
          <input id="bidFiles" type="file" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} style={inputStyle} />
        </Field>
        {files.length > 0 && <ul>{files.map((x) => <li key={`${x.name}-${x.size}`}>{x.name}</li>)}</ul>}
        {message && <Alert kind="error">{message}</Alert>}
        {failed && <Alert kind="error">Your bid was submitted, but these files could not be attached: {failed.names.join("; ")}. <Link href={`/bids/${encodeURIComponent(failed.bidId)}`}>Open your bid</Link> to attach them again.</Alert>}
        <Btn type="submit" kind="primary" disabled={busy || failed !== null}>{busy ? "Submitting…" : "Submit bid"}</Btn>
      </form>
    </Page>
  );
}

/** My bids (Supplier) / bids of one tender (Broker, Administrator, Committee: the server applies sealed-bid and assignment rules). */
function TenderBidListPage({ tenderId }: { tenderId?: string }) {
  const me = useSession();
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<unknown>("GET", `/api/bids${qs({ tenderId, limit: PAGE, skip })}`), [tenderId, skip]);
  return (
    <Page title={tenderId ? "Bids for this tender" : "My bids"} intro={tenderId ? "Bids appear here only when your role may see them; sealed bids stay hidden until the tender closes." : "Your submissions and their status."}>
      {tenderId && <p><Link href={`/tenders/${encodeURIComponent(tenderId)}`}>Back to the tender</Link></p>}
      {tenderId && (me?.roleName === "Administrator" || me?.roleName === "Procurement Broker") && <PriceInsightsPanel tenderId={tenderId} />}
      {state.kind === "loading" && <Loading>Loading bids…</Loading>}
      {state.kind === "signedOut" && <SignedOut next={tenderId ? `/tenders/${tenderId}/bids` : "/bids"} />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const bids = listOf<BidDto>(state.data, "bids");
        return (
          <>
            {bids.length === 0 ? <Empty>No bids to show.</Empty> : (
              <Table caption="Bids" head={["Submitted", "Tender", "Amount", "Compliance", "Status"]}>
                {bids.map((b) => (
                  <tr key={b.bidId}>
                    <td style={td}><Link href={`/bids/${encodeURIComponent(b.bidId)}`}>{when(b.submissionDate)}</Link></td>
                    <td style={td}><Link href={`/tenders/${encodeURIComponent(b.tenderId)}`}>Tender</Link></td>
                    <td style={td}>{money(b.financialProposal)}</td><td style={td}>{b.complianceStatus}</td><td style={td}><StatusBadge status={b.status} /></td>
                  </tr>
                ))}
              </Table>
            )}
            <Pager skip={skip} limit={PAGE} count={bids.length} onSkip={setSkip} />
          </>
        );
      })()}
    </Page>
  );
}

/** My bids for a Supplier (no tender), the bids of one tender for staff. */
export function BidListPage({ tenderId }: { tenderId?: string }) { return tenderId ? <TenderBidListPage tenderId={tenderId} /> : <MyBidsPage />; }

/** Bid details: proposal, status, documents, and (own bid only, while Submitted) edit and withdraw with confirmation. */
export function BidDetailPage({ bidId }: { bidId: string }) {
  const me = useSession();
  const { state, reload } = useResource(() => api<{ bid: BidDto }>("GET", `/api/bids/${encodeURIComponent(bidId)}`), [bidId]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const withdraw = () => {
    if (busy) return;
    setBusy(true);
    void api("POST", `/api/bids/${encodeURIComponent(bidId)}/withdraw`, {}).then((r) => { setBusy(false); setConfirm(false); setMessage(r.ok ? { kind: "success", text: r.message } : { kind: "error", text: r.message }); if (r.ok) reload(); });
  };
  return (
    <Page title="Bid details">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next={`/bids/${bidId}`} />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const b = state.data.bid;
        return (
          <>
            <section style={card} aria-label="Bid">
              <p><StatusBadge status={b.status} /> Compliance: {b.complianceStatus}</p>
              <p>Submitted {when(b.submissionDate)} · Amount {money(b.financialProposal)}</p>
              <h3>Technical proposal</h3><p style={{ whiteSpace: "pre-wrap" }}>{b.technicalProposal}</p>
            </section>
            {message && <Alert kind={message.kind}>{message.text}</Alert>}
            <p><Link href={`/tenders/${encodeURIComponent(b.tenderId)}`}>View the tender</Link></p>
            {me?.roleName === "Supplier" && canChangeBid(b.status) && <Btn kind="danger" onClick={() => setConfirm(true)} disabled={busy}>Withdraw bid</Btn>}
            {confirm && <ConfirmDialog title="Withdraw this bid?" body="A withdrawn bid cannot be reinstated." confirmLabel="Withdraw" busy={busy} onCancel={() => setConfirm(false)} onConfirm={withdraw} />}
            {me?.roleName === "Supplier" && <MyBidStatusPanel bidId={b.bidId} />}
            <p><Link href={`/assistant?bidId=${encodeURIComponent(b.bidId)}`}>Ask the AI assistant about this bid</Link></p>
            {me?.roleName !== undefined && me.roleName !== "Supplier" && <ComplianceMatrixPanel bidId={b.bidId} />}
            <DocumentPanel entityType="bid" entityId={b.bidId} embedded />
          </>
        );
      })()}
    </Page>
  );
}
