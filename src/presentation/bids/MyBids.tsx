"use client";
import Link from "next/link";
import { useState } from "react";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { Alert, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, money, td, when } from "@/presentation/shell/ui";
import type { BidDto } from "./bidView";

export interface TrackedBidDto {
  bid: BidDto;
  tender: { tenderId: string; title: string; category: string; status: string; publicationDate: string | null; submissionDeadline: string } | null;
  stage: { label: string; detail: string; canEdit: boolean };
  timeline?: Array<{ label: string; at: string }>;
}
const STATUSES = ["Submitted", "Under Evaluation", "Accepted", "Rejected", "Withdrawn"];
const PAGE = 20;
const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;

/** Supplier "My bids": every bid the supplier submitted (withdrawn ones included, as history), with the tender, dates, deadline and where it stands. Own bids only. */
export function MyBidsPage() {
  const [status, setStatus] = useState("");
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<unknown>("GET", `/api/my-bids${qs({ status, limit: PAGE, skip })}`), [status, skip]);
  return (
    <Page title="My bids" intro="Your submissions and where each one stands. Only you can see your bids.">
      <Field label="Status" id="mbs"><select id="mbs" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field>
      {state.kind === "loading" && <Loading>Loading your bids…</Loading>}
      {state.kind === "signedOut" && <SignedOut next="/bids" />}
      {state.kind === "forbidden" && <Alert kind="error">This page is for suppliers.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<TrackedBidDto>(state.data, "bids");
        return (
          <>
            {rows.length === 0 ? <Empty>You have not submitted any bids yet. <Link href="/tenders">Browse open tenders</Link>.</Empty> : (
              <Table caption="My bids" head={["Tender", "Submitted", "Deadline", "Amount", "Bid status", "Stage"]}>
                {rows.map((r) => (
                  <tr key={r.bid.bidId}>
                    <td style={td}><Link href={`/bids/${encodeURIComponent(r.bid.bidId)}`}>{r.tender?.title ?? "Tender"}</Link>{r.tender ? <div style={{ fontSize: 12 }}>{r.tender.category} · {r.tender.status}</div> : null}</td>
                    <td style={td}>{when(r.bid.submissionDate)}</td>
                    <td style={td}>{r.tender ? when(r.tender.submissionDeadline) : ""}</td>
                    <td style={td}>{money(r.bid.financialProposal)}</td>
                    <td style={td}><StatusBadge status={r.bid.status} /></td>
                    <td style={td}>{r.stage.label}</td>
                  </tr>
                ))}
              </Table>
            )}
            <Pager skip={skip} limit={PAGE} count={rows.length} onSkip={setSkip} />
          </>
        );
      })()}
    </Page>
  );
}

/** On a supplier's bid page: the tender, the stage in plain words and the dates that matter. */
export function MyBidStatusPanel({ bidId }: { bidId: string }) {
  const { state } = useResource(() => api<TrackedBidDto>("GET", `/api/my-bids/${encodeURIComponent(bidId)}`), [bidId]);
  if (state.kind !== "ready") return null;
  const t = state.data;
  return (
    <section style={card} aria-label="Bid progress">
      <h3>Where this bid stands</h3>
      <p><strong>{t.stage.label}.</strong> {t.stage.detail}</p>
      {t.tender && <p>Tender: <Link href={`/tenders/${encodeURIComponent(t.tender.tenderId)}`}>{t.tender.title}</Link> ({t.tender.status}) · Deadline {when(t.tender.submissionDeadline)}</p>}
      {t.timeline && t.timeline.length > 0 && <ul aria-label="Dates">{t.timeline.map((e) => <li key={e.label}>{e.label}: {when(e.at)}</li>)}</ul>}
    </section>
  );
}
