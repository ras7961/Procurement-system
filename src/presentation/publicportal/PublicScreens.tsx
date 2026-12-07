"use client";
import Link from "next/link";
import { useState } from "react";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { Alert, Empty, Field, Loading, Page, Pager, StatusBadge, Table, card, inputStyle, money, td, when } from "@/presentation/shell/ui";

interface PublicTender {
  tenderId: string; title: string; category: string; description: string; status: string; requirements: string[]; evaluationCriteria: string[];
  publicationDate: string | null; submissionDeadline: string; award: { awardedOn: string; supplierName: string; contractAmount: number | null } | null;
}
interface Stats {
  generatedAt: string; basedOnTenders: number; truncated: boolean; tendersByStatus: Record<string, number>;
  tendersByCategory: Array<{ category: string; count: number }>; publishedPerMonth: Array<{ month: string; count: number }>; awardedContracts: { count: number; totalAmount: number };
}
const PAGE = 15;
const NOTE = "This page shows only public tender notices and summary figures. Bids, evaluations and supplier information are confidential and are never shown here.";

function Tile({ label, value }: { label: string; value: string | number }) {
  return <div style={{ ...card, flex: "1 1 150px", textAlign: "center" }}><div style={{ fontSize: 28, fontWeight: 700 }}>{value}</div><div>{label}</div></div>;
}

function Statistics() {
  const { state } = useResource(() => api<Stats>("GET", "/api/public/statistics"), []);
  if (state.kind === "loading") return <Loading>Loading statistics…</Loading>;
  if (state.kind !== "ready") return null;
  const s = state.data;
  const max = Math.max(1, ...s.publishedPerMonth.map((m) => m.count));
  return (
    <section aria-label="Public procurement statistics">
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Tile label="Open for bids" value={s.tendersByStatus.Published ?? 0} />
        <Tile label="Closed, being evaluated" value={s.tendersByStatus.Closed ?? 0} />
        <Tile label="Awarded" value={s.tendersByStatus.Awarded ?? 0} />
        <Tile label="Total value of awarded contracts" value={money(s.awardedContracts.totalAmount)} />
      </div>
      {s.publishedPerMonth.length > 0 && (
        <div style={card}>
          <h3>Tenders published per month</h3>
          {s.publishedPerMonth.map((m) => <div key={m.month} style={{ display: "flex", gap: 8, alignItems: "center" }}><span style={{ width: 70 }}>{m.month}</span><div role="img" aria-label={`${m.count} tenders`} style={{ background: "var(--accent, #1b6e3a)", height: 12, width: `${(m.count / max) * 60}%`, minWidth: 4 }} /><span>{m.count}</span></div>)}
        </div>
      )}
      {s.tendersByCategory.length > 0 && <Table caption="Tenders by category" head={["Category", "Tenders"]}>{s.tendersByCategory.map((c) => <tr key={c.category}><td style={td}>{c.category}</td><td style={td}>{c.count}</td></tr>)}</Table>}
      <p style={{ fontSize: 12 }}>Based on {s.basedOnTenders} published tenders{s.truncated ? " (the most recent only)" : ""}, as of {when(s.generatedAt)}.</p>
    </section>
  );
}

/** Public transparency portal: no sign-in. Published tenders, their status, permitted award information and summary statistics. */
export function PublicPortalPage() {
  const [status, setStatus] = useState("");
  const [skip, setSkip] = useState(0);
  const { state } = useResource(() => api<unknown>("GET", `/api/public/tenders${qs({ status, limit: PAGE, skip })}`), [status, skip]);
  return (
    <Page title="Public procurement transparency" intro="Published tenders and their outcomes.">
      <Alert kind="info">{NOTE}</Alert>
      <Statistics />
      <h2>Tenders</h2>
      <Field label="Status" id="ps"><select id="ps" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option><option value="Published">Open for bids</option><option value="Closed">Closed</option><option value="Awarded">Awarded</option></select></Field>
      {state.kind === "loading" && <Loading>Loading tenders…</Loading>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<PublicTender>(state.data, "tenders");
        return (
          <>
            {rows.length === 0 ? <Empty>No public tenders to show.</Empty> : (
              <Table caption="Public tenders" head={["Tender", "Category", "Status", "Deadline", "Awarded to"]}>
                {rows.map((t) => <tr key={t.tenderId}><td style={td}><Link href={`/public/tenders/${encodeURIComponent(t.tenderId)}`}>{t.title}</Link></td><td style={td}>{t.category}</td><td style={td}><StatusBadge status={t.status} /></td><td style={td}>{when(t.submissionDeadline)}</td><td style={td}>{t.award ? t.award.supplierName : ""}</td></tr>)}
              </Table>
            )}
            <Pager skip={skip} limit={PAGE} count={rows.length} onSkip={setSkip} />
          </>
        );
      })()}
    </Page>
  );
}

export function PublicTenderPage({ tenderId }: { tenderId: string }) {
  const { state } = useResource(() => api<{ tender: PublicTender }>("GET", `/api/public/tenders/${encodeURIComponent(tenderId)}`), [tenderId]);
  return (
    <Page title="Public tender notice">
      <p><Link href="/public">All public tenders</Link></p>
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {(state.kind === "error" || state.kind === "forbidden" || state.kind === "signedOut") && <Alert kind="error">This tender is not available.</Alert>}
      {state.kind === "ready" && (() => {
        const t = state.data.tender;
        return (
          <section style={card}>
            <h2>{t.title}</h2>
            <p><StatusBadge status={t.status} /> · {t.category} · Deadline {when(t.submissionDeadline)}{t.publicationDate ? ` · Published ${when(t.publicationDate)}` : ""}</p>
            <p style={{ whiteSpace: "pre-wrap" }}>{t.description}</p>
            {t.requirements.length > 0 && <><h3>Requirements</h3><ul>{t.requirements.map((r, i) => <li key={i}>{r}</li>)}</ul></>}
            {t.evaluationCriteria.length > 0 && <><h3>Evaluation criteria</h3><ul>{t.evaluationCriteria.map((r, i) => <li key={i}>{r}</li>)}</ul></>}
            {t.award && <><h3>Award</h3><p>Awarded on {when(t.award.awardedOn)} to <strong>{t.award.supplierName}</strong>{t.award.contractAmount !== null ? ` for ${money(t.award.contractAmount)}` : ""}.</p></>}
            <Alert kind="info">{NOTE}</Alert>
          </section>
        );
      })()}
    </Page>
  );
}
