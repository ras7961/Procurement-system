"use client";
import Link from "next/link";
import { api } from "@/presentation/shell/apiClient";
import { useResource } from "@/presentation/shell/useResource";
import { Alert, Empty, Loading, Page, StatusBadge, Table, card, money, td, when } from "@/presentation/shell/ui";

const BASIS: Record<string, string> = { fact: "Fact from the records", indicator: "Indicator", estimate: "Estimate" };
interface Insight { id: string; severity: string; basis: string; title: string; explanation: string }
interface PriceData {
  tender: { title: string; category: string; estimatedBudget: number };
  analysis: { perBid: Array<{ bidId: string; amount: number; ratioToBudget: number; deviationFromBidMedian: number | null }>; medianBid: number | null; benchmark: { sampleSize: number; lowRatio: number; medianRatio: number; highRatio: number } | null; insights: Insight[] };
  notice: string;
}

/** Price insights for one tender (shown to Administrators and the tender's Broker once bids are open). Every line says whether it is a fact, an indicator or an estimate. */
export function PriceInsightsPanel({ tenderId }: { tenderId: string }) {
  const { state } = useResource(() => api<PriceData>("GET", `/api/insights/price/${encodeURIComponent(tenderId)}`), [tenderId]);
  if (state.kind === "loading") return <Loading>Loading price insights…</Loading>;
  if (state.kind !== "ready") return null;
  const { analysis: a, notice } = state.data;
  return (
    <section style={card} aria-label="Price insights">
      <h3>Price insights</h3>
      <Alert kind="info">{notice}</Alert>
      <p>Estimated budget {money(state.data.tender.estimatedBudget)}{a.medianBid !== null ? ` · Median bid ${money(a.medianBid)}` : ""}{a.benchmark ? ` · Past awards in this category: ${Math.round(a.benchmark.lowRatio * 100)}% to ${Math.round(a.benchmark.highRatio * 100)}% of budget (${a.benchmark.sampleSize})` : ""}</p>
      <ul aria-label="Insights" style={{ paddingLeft: 18 }}>
        {a.insights.map((i) => <li key={i.id}><strong>{i.title}</strong> <em>({BASIS[i.basis] ?? i.basis})</em><div>{i.explanation}</div></li>)}
      </ul>
    </section>
  );
}

interface ContractRiskRow {
  contractId: string; contractReference: string; contractTitle: string; endDate: string;
  risk: { level: string; reasons: Array<{ level: string; text: string }>; milestones: Array<{ milestoneId: string; name: string; dueDate: string; status: string; level: string | null; reasons: string[] }> };
}
/** Active contracts that may be at risk of delay, highest risk first, each with its reasons. "Insufficient data" is shown as such, never guessed. */
export function DelayRiskPage() {
  const { state } = useResource(() => api<{ contracts: ContractRiskRow[]; notice: string }>("GET", "/api/insights/delay-risk"), []);
  return (
    <Page title="Contract delay risk" intro="Active contracts whose milestones, deadlines or supplier history suggest a possible delay.">
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <Alert kind="error">Please <Link href="/login?next=/insights/delay-risk">sign in</Link> to continue.</Alert>}
      {state.kind === "forbidden" && <Alert kind="error">This page is for Administrators and Procurement Brokers.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (
        <>
          <Alert kind="info">{state.data.notice}</Alert>
          {state.data.contracts.length === 0 ? <Empty>There are no active contracts to assess.</Empty> : (
            <Table caption="Contract delay risk" head={["Contract", "Ends", "Risk", "Why"]}>
              {state.data.contracts.map((c) => (
                <tr key={c.contractId}>
                  <td style={td}><Link href={`/contracts/${encodeURIComponent(c.contractId)}`}>{c.contractReference}</Link><div>{c.contractTitle}</div></td>
                  <td style={td}>{when(c.endDate)}</td>
                  <td style={td}><StatusBadge status={c.risk.level} /></td>
                  <td style={td}><ul style={{ margin: 0, paddingLeft: 16 }}>{c.risk.reasons.map((r, i) => <li key={i}>{r.text}</li>)}</ul></td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Page>
  );
}
