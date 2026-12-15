"use client";
import Link from "next/link";
import { api } from "@/presentation/shell/apiClient";
import { isObj, listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import type { EvaluationDto } from "@/presentation/evaluation/evaluationView";
import type { SupplierDto } from "@/presentation/suppliers/supplierView";
import { Alert, Empty, Loading, StatusBadge, Table, card, money, td, when } from "@/presentation/shell/ui";

export interface RankedBidDto {
  bidId: string; supplierId: string; evaluatedPrice: number; fullyEvaluated: boolean; evaluationsCompleted: number;
  meanTechnicalScore: number | null; meanFinancialScore: number | null; meanTotalScore: number | null;
  compliant: boolean | null; qualified: boolean | null; rank: number | null; tied: boolean;
}
export interface CommitteeReportDto {
  reportId: string; tenderId: string; submittedBy: string; submittedAt: string; recommendedBidId: string | null;
  summary: string; ranking: RankedBidDto[]; status: string; version: number; supersedesReportId: string | null; reevaluationId: string | null;
}
export interface CommitteeResultsDto { method: string; round: number; countedMembers: number; requiredMembers: number; collectiveReady: boolean; ranking: RankedBidDto[] }
export interface CriterionDto { criterionId: string; name: string; description?: string; guidance?: string; maxScore: number; weight: number }
export interface MethodologyDto { method: string; procurementType: string; minimumTechnicalScore: number | null; technicalWeight: number | null; financialWeight: number | null; criteria: CriterionDto[] }

interface ReviewData {
  report: CommitteeReportDto | null;
  results: CommitteeResultsDto | null;
  methodology: MethodologyDto | null;
  evaluations: EvaluationDto[];
  suppliers: Record<string, string>;
}

const METHOD_LABEL: Record<string, string> = {
  LowestEvaluatedPrice: "Lowest evaluated price (technical qualification, then price)",
  WeightedTechnicalFinancial: "Weighted technical and financial score (highest total)",
};
const score = (v: number | null | undefined) => (typeof v === "number" ? String(v) : "—");

/** Read-only review of the committee's submitted report, ranking and every member's scores, for the person deciding the award. */
export function CommitteeEvaluationReview({ tenderId, selectedSupplierId, recommendedBidId }: { tenderId: string; selectedSupplierId: string; recommendedBidId: string }) {
  const { state } = useResource<ReviewData>(async () => {
    const base = `/api/tenders/${encodeURIComponent(tenderId)}`;
    const [report, results, evals, setup] = await Promise.all([
      api<{ report: CommitteeReportDto }>("GET", `${base}/evaluation-report`),
      api<CommitteeResultsDto>("GET", `${base}/evaluation-results`),
      api<unknown>("GET", `/api/evaluations?tenderId=${encodeURIComponent(tenderId)}&limit=500`),
      api<unknown>("GET", `${base}/evaluation-setup`),
    ]);
    if (!report.ok) return report;
    const ranking = results.ok && Array.isArray(results.data.ranking) ? results.data.ranking : [];
    const supplierIds = [...new Set([selectedSupplierId, ...ranking.map((r) => r.supplierId)])].filter((id) => typeof id === "string" && id !== "");
    const fetched = await Promise.all(supplierIds.map((id) => api<{ supplier: SupplierDto }>("GET", `/api/suppliers/${encodeURIComponent(id)}`)));
    const suppliers: Record<string, string> = {};
    fetched.forEach((r, i) => { if (r.ok) suppliers[supplierIds[i]] = r.data.supplier.companyName; });
    const methodology = setup.ok && isObj(setup.data) && isObj(setup.data.methodology) ? (setup.data.methodology as unknown as MethodologyDto) : null;
    return {
      ok: true as const,
      message: "",
      data: {
        report: report.data.report,
        results: results.ok ? results.data : null,
        methodology,
        evaluations: evals.ok ? listOf<EvaluationDto>(evals.data, "evaluations") : [],
        suppliers,
      },
    };
  }, [tenderId, selectedSupplierId]);

  if (state.kind === "loading") return <Loading>Loading the committee evaluation…</Loading>;
  if (state.kind === "signedOut") return <Alert kind="error">Please sign in to review the committee evaluation.</Alert>;
  if (state.kind === "forbidden") return <Alert kind="error">The committee evaluation is not available to you.</Alert>;
  if (state.kind === "error") return <Alert kind="error">{state.message}</Alert>;

  const { report, results, methodology, evaluations, suppliers } = state.data;
  const ranking = results?.ranking ?? report?.ranking ?? [];
  const byBid = new Map(ranking.map((r) => [r.bidId, r]));
  const round = results?.round;
  const visible = round === undefined ? evaluations : evaluations.filter((e) => e.round === round);
  const supplierOf = (bidId: string) => byBid.get(bidId)?.supplierId;
  const bidLabel = (bidId: string | null) => {
    if (bidId === null || bidId === "") return "No bid recommended";
    const supplierId = supplierOf(bidId);
    const name = supplierId ? suppliers[supplierId] : undefined;
    return name ? `${name} (bid ${bidId.slice(0, 8)})` : `Bid ${bidId.slice(0, 8)}`;
  };
  const supplierLabel = (supplierId: string) => <Link href={`/suppliers/${encodeURIComponent(supplierId)}`}>{suppliers[supplierId] ?? `Supplier ${supplierId.slice(0, 8)}`}</Link>;
  const criterionName = (criterionId: string) => methodology?.criteria.find((c) => c.criterionId === criterionId)?.name ?? `Criterion ${criterionId.slice(0, 8)}`;

  return (
    <section style={{ ...card, marginTop: 16 }} aria-label="Committee evaluation">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>What the Evaluation Committee decided and scored</h2>
      <p><small>Read-only. The committee&apos;s submitted report, computed ranking and every counted member&apos;s scores. This is decision support; your approval is the accountable decision.</small></p>

      <h3>Submitted report</h3>
      {report ? (
        <>
          <p>
            Recommendation: <strong>{bidLabel(report.recommendedBidId)}</strong>
            {recommendedBidId !== "" && report.recommendedBidId !== recommendedBidId ? <> · the award records bid <strong>{recommendedBidId.slice(0, 8)}</strong></> : null}
            {" "}· submitted {when(report.submittedAt)} by {report.submittedBy.slice(0, 8)} · version {report.version}
          </p>
          <p style={{ whiteSpace: "pre-wrap" }}>{report.summary}</p>
          {report.supersedesReportId && <p><small>This report supersedes an earlier report (version {report.version - 1}).</small></p>}
        </>
      ) : <Empty>No committee report is available.</Empty>}

      <h3>Computed ranking</h3>
      {results === null && ranking.length === 0 ? <Empty>The computed ranking is not available.</Empty> : ranking.length === 0 ? <Empty>No eligible bid is ranked.</Empty> : (
        <>
          <p><small>{results ? `${results.countedMembers} counted member(s); ${results.requiredMembers} required. ` : ""}{results && !results.collectiveReady ? "Some evaluations are still incomplete, so this ranking may change." : "Computed from the counted members' completed evaluations."}</small></p>
          <Table caption="Computed ranking (decision support; a tie is not a decision)" head={["Rank", "Supplier", "Evaluated price", "Mean technical", "Mean financial", "Mean total", "Compliant", "Qualified", "Fully evaluated"]}>
            {ranking.map((r) => (
              <tr key={r.bidId}>
                <td style={td}>{r.rank ?? "—"}{r.tied ? " (tied)" : ""}</td>
                <td style={td}>{supplierLabel(r.supplierId)} <small>(bid {r.bidId.slice(0, 8)})</small></td>
                <td style={td}>{money(r.evaluatedPrice)}</td>
                <td style={td}>{score(r.meanTechnicalScore)}</td>
                <td style={td}>{score(r.meanFinancialScore)}</td>
                <td style={td}>{score(r.meanTotalScore)}</td>
                <td style={td}>{r.compliant === null ? "—" : r.compliant ? "Compliant" : "Non-compliant"}</td>
                <td style={td}>{r.qualified === null ? "—" : r.qualified ? "Yes" : "No"}</td>
                <td style={td}>{r.fullyEvaluated ? "Yes" : `No (${r.evaluationsCompleted} completed)`}</td>
              </tr>
            ))}
          </Table>
        </>
      )}

      <h3>Methodology</h3>
      {methodology ? (
        <>
          <p>{METHOD_LABEL[methodology.method] ?? methodology.method} · {methodology.procurementType}
            {methodology.minimumTechnicalScore !== null ? <> · minimum technical score {score(methodology.minimumTechnicalScore)}</> : null}
            {methodology.technicalWeight !== null && methodology.financialWeight !== null ? <> · weights {methodology.technicalWeight}% technical / {methodology.financialWeight}% financial</> : null}
          </p>
          {methodology.criteria.length === 0 ? <p><small>No criterion breakdown: evaluators entered one technical score.</small></p> : (
            <Table caption="Criteria used by the committee" head={["Criterion", "Max score", "Weight", "Guidance"]}>
              {methodology.criteria.map((c) => <tr key={c.criterionId}><td style={td}>{c.name}</td><td style={td}>{c.maxScore}</td><td style={td}>{c.weight}%</td><td style={td}>{c.guidance ?? ""}</td></tr>)}
            </Table>
          )}
        </>
      ) : <Empty>The methodology is not available.</Empty>}

      <h3>Each member&apos;s scores{round === undefined ? "" : ` (round ${round})`}</h3>
      {visible.length === 0 ? <Empty>No member evaluations are available.</Empty> : (
        <Table caption="Counted members' evaluations" head={["Bid", "Member", "Status", "Technical", "Financial", "Total", "Compliance", "Comments and criteria"]}>
          {visible.map((e) => {
            const supplierId = supplierOf(e.bidId);
            return (
              <tr key={e.evaluationId}>
                <td style={td}>{supplierId ? supplierLabel(supplierId) : `Bid ${e.bidId.slice(0, 8)}`} <small>(bid {e.bidId.slice(0, 8)})</small></td>
                <td style={td}>{e.evaluatorId.slice(0, 8)}</td>
                <td style={td}><StatusBadge status={e.evaluationStatus} /></td>
                <td style={td}>{score(e.technicalScore)}</td>
                <td style={td}>{score(e.financialScore)}</td>
                <td style={td}>{score(e.totalScore)}</td>
                <td style={td}>{e.complianceResult ? <StatusBadge status={e.complianceResult} /> : "—"}</td>
                <td style={td}>
                  {e.comments || (e.criterionScores && e.criterionScores.length > 0) ? (
                    <details>
                      <summary>{e.criterionScores && e.criterionScores.length > 0 ? "Scores and comments" : "Comment"}</summary>
                      {e.criterionScores && e.criterionScores.length > 0 && (
                        <ul>
                          {e.criterionScores.map((s) => (
                            <li key={s.criterionId}>
                              <strong>{criterionName(s.criterionId)}:</strong> {s.score}
                              {s.comment ? <> — {s.comment}</> : null}
                              {s.evidenceReference ? <> <small>(evidence: {s.evidenceReference})</small></> : null}
                            </li>
                          ))}
                        </ul>
                      )}
                      {e.comments && <p style={{ whiteSpace: "pre-wrap" }}>{e.comments}</p>}
                    </details>
                  ) : "—"}
                </td>
              </tr>
            );
          })}
        </Table>
      )}
    </section>
  );
}
