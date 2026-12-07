"use client";
import Link from "next/link";
import { api } from "@/presentation/shell/apiClient";
import { useResource } from "@/presentation/shell/useResource";
import type { AwardDto } from "@/presentation/awards/AwardScreens";
import type { BidDto } from "@/presentation/bids/bidView";
import type { SupplierDto } from "@/presentation/suppliers/supplierView";
import type { TenderDto } from "@/presentation/tenders/tenderView";
import { Alert, Loading, card, money, when } from "@/presentation/shell/ui";

export interface AwardFacts { award: AwardDto; tender: TenderDto | null; bid: BidDto | null; supplier: SupplierDto | null }

/** Loads everything a person needs to write the contract: the award decision, the tender, the winning bid and the winning supplier. Each read is
 *  made through the normal API, so the server's access rules still apply; a part that cannot be read is simply left out. */
export function useAwardFacts(awardId: string) {
  return useResource<AwardFacts>(async () => {
    const a = await api<{ award: AwardDto }>("GET", `/api/awards/${encodeURIComponent(awardId)}`);
    if (!a.ok) return a;
    const award = a.data.award;
    const [t, b, s] = await Promise.all([
      api<{ tender: TenderDto }>("GET", `/api/tenders/${encodeURIComponent(award.tenderId)}`),
      api<{ bid: BidDto }>("GET", `/api/bids/${encodeURIComponent(award.recommendedBidId)}`),
      api<{ supplier: SupplierDto }>("GET", `/api/suppliers/${encodeURIComponent(award.selectedSupplierId)}`),
    ]);
    return { ok: true as const, data: { award, tender: t.ok ? t.data.tender : null, bid: b.ok ? b.data.bid : null, supplier: s.ok ? s.data.supplier : null }, message: "" };
  }, [awardId]);
}

/** The read-only reference panel: what was tendered, who won, at what price, and why. Shown beside the contract form. */
export function AwardReferencePanel({ awardId }: { awardId: string }) {
  const { state } = useAwardFacts(awardId);
  if (state.kind === "loading") return <Loading>Loading the award details…</Loading>;
  if (state.kind !== "ready") return <Alert kind="error">The award details could not be loaded.</Alert>;
  const { award, tender, bid, supplier } = state.data;
  const approval = award.decisions?.find((d) => d.decision === "Approved" || d.decision === "approve");
  return (
    <aside style={card} aria-label="Award reference" className="reference-panel">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>Award reference</h2>
      <p><small>Read-only. Use these details while you write the contract.</small></p>
      <h3>Winning supplier</h3>
      {supplier ? <dl className="facts"><dt>Company</dt><dd>{supplier.companyName}</dd><dt>Registration no.</dt><dd>{supplier.registrationNumber}</dd><dt>Email</dt><dd>{supplier.email}</dd><dt>Phone</dt><dd>{supplier.phoneNumber}</dd><dt>Address</dt><dd>{supplier.address}</dd></dl> : <p>Supplier details are not available.</p>}
      <h3>Winning bid</h3>
      {bid ? <><dl className="facts"><dt>Offer</dt><dd>{money(bid.financialProposal)}</dd><dt>Submitted</dt><dd>{when(bid.submissionDate)}</dd></dl><details><summary>Technical proposal</summary><p style={{ whiteSpace: "pre-wrap" }}>{bid.technicalProposal}</p></details></> : <p>Bid details are not available.</p>}
      <h3>Tender</h3>
      {tender ? <><p><Link href={`/tenders/${encodeURIComponent(tender.tenderId)}`}>{tender.title}</Link></p><dl className="facts"><dt>Category</dt><dd>{tender.category}</dd><dt>Estimated budget</dt><dd>{money(tender.estimatedBudget)}</dd></dl><p style={{ whiteSpace: "pre-wrap" }}>{tender.description}</p>{tender.requirements.length > 0 && <><h4>Requirements</h4><ul>{tender.requirements.map((r, i) => <li key={i}>{r}</li>)}</ul></>}{tender.evaluationCriteria.length > 0 && <><h4>Evaluation criteria</h4><ul>{tender.evaluationCriteria.map((r, i) => <li key={i}>{r}</li>)}</ul></>}</> : <p>Tender details are not available.</p>}
      <h3>Award decision</h3>
      <p>{approval ? <>Approved {when(approval.decidedAt)}. Justification: {approval.justification}</> : "The award is approved."}</p>
    </aside>
  );
}

/** The "this tender is awarded" notice: who won, at what price, and the next step (create the contract, or open the one that exists). Staff only. */
export function AwardedNotice({ awardId }: { awardId: string }) {
  const { state } = useAwardFacts(awardId);
  const contracts = useResource<{ contracts: Array<{ contractId: string; awardId: string; contractReference: string }> }>(() => api("GET", "/api/contracts?limit=100"), [awardId]);
  if (state.kind !== "ready") return null;
  const { tender, bid, supplier } = state.data;
  const existing = contracts.state.kind === "ready" ? contracts.state.data.contracts.find((c) => c.awardId === awardId) : undefined;
  return (
    <section style={card} aria-label="Awarded" className="awarded-notice">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>Awarded{tender ? `: ${tender.title}` : ""}</h2>
      <p>This tender has been awarded to <strong>{supplier?.companyName ?? "the selected supplier"}</strong>{bid ? <> for <strong>{money(bid.financialProposal)}</strong></> : null}. The award was decided by an authorized person, not by AI.</p>
      {contracts.state.kind === "loading" ? <Loading>Checking for a contract…</Loading> : existing ? <p>Contract <Link href={`/contracts/${encodeURIComponent(existing.contractId)}`}>{existing.contractReference}</Link> has been created. <a href={`/api/contracts/${encodeURIComponent(existing.contractId)}/pdf`} download>Download contract (PDF)</a></p> : <p><Link href={`/contracts/new?awardId=${encodeURIComponent(awardId)}`}><strong>Next step: create the contract</strong></Link></p>}
    </section>
  );
}
