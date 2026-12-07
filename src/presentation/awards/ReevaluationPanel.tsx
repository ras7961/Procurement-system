"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/presentation/shell/apiClient";
import { isObj } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { Alert, Btn, ConfirmDialog, Empty, Loading, StatusBadge, Table, td, when } from "@/presentation/shell/ui";

export interface ReevaluationDto { reevaluationId: string; round: number; awardId: string; previousReportId: string; reason: string; initiatedAt: string; status: string; replacementReportId: string | null; completedAt: string | null }
export interface ReportRefDto { reportId: string; version: number; supersedesReportId: string | null; reevaluationId: string | null; current: boolean }
export function readReevaluations(data: unknown): { reevaluations: ReevaluationDto[]; reports: ReportRefDto[] } {
  if (!isObj(data)) return { reevaluations: [], reports: [] };
  return { reevaluations: Array.isArray(data.reevaluations) ? (data.reevaluations as ReevaluationDto[]) : [], reports: Array.isArray(data.reports) ? (data.reports as ReportRefDto[]) : [] };
}

/** Reevaluation history for a tender, and (for the Evaluation Committee, on a returned award) the action that starts one. The server enforces who may start it. */
export function ReevaluationPanel({ tenderId, awardId, awardStatus, role }: { tenderId: string; awardId: string; awardStatus: string; role: string | undefined }) {
  const r = useResource(() => api<unknown>("GET", `/api/tenders/${encodeURIComponent(tenderId)}/reevaluations`), [tenderId]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  if (r.state.kind === "forbidden" || r.state.kind === "signedOut") return null;
  const start = () => { if (busy) return; setBusy(true); void api("POST", `/api/awards/${encodeURIComponent(awardId)}/reevaluation`, {}).then((x) => { setBusy(false); setConfirm(false); setMessage({ kind: x.ok ? "success" : "error", text: x.message }); if (x.ok) r.reload(); }); };
  const openRound = r.state.kind === "ready" && readReevaluations(r.state.data).reevaluations.some((x) => x.status === "Open");
  const canStart = role === "Evaluation Committee" && awardStatus === "ReturnedForReevaluation" && !openRound;
  return (
    <section aria-label="Reevaluation" style={{ marginTop: 24 }}>
      <h2>Reevaluation</h2>
      {r.state.kind === "loading" && <Loading>Loading reevaluation history…</Loading>}
      {r.state.kind === "error" && <Alert kind="error">{r.state.message}</Alert>}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {openRound && <p>A reevaluation is open. The committee re-scores the bids and submits a replacement report; the earlier report stays on record.</p>}
      {canStart && <p><Btn kind="primary" onClick={() => setConfirm(true)} disabled={busy}>Start reevaluation</Btn></p>}
      {confirm && <ConfirmDialog title="Start reevaluation?" body="This opens a new evaluation round for the tender. The earlier report stays on record and a replacement report will supersede it." confirmLabel="Start reevaluation" busy={busy} onCancel={() => setConfirm(false)} onConfirm={start} />}
      {r.state.kind === "ready" && (() => {
        const { reevaluations, reports } = readReevaluations(r.state.data);
        return (
          <>
            {reevaluations.length === 0 ? <Empty>No reevaluation has been started for this tender.</Empty> : (
              <Table caption="Reevaluations" head={["Round", "Started", "Reason", "Status", "Replacement report"]}>
                {reevaluations.map((x) => <tr key={x.reevaluationId}><td style={td}>{x.round}</td><td style={td}>{when(x.initiatedAt)}</td><td style={td}>{x.reason}</td><td style={td}><StatusBadge status={x.status} /></td><td style={td}>{x.replacementReportId ?? "Pending"}</td></tr>)}
              </Table>
            )}
            {reports.length > 0 && (
              <Table caption="Evaluation report versions" head={["Version", "Supersedes", "Current"]}>
                {reports.map((x) => <tr key={x.reportId}><td style={td}>v{x.version}</td><td style={td}>{x.supersedesReportId ?? "–"}</td><td style={td}>{x.current ? "Current" : "Superseded"}</td></tr>)}
              </Table>
            )}
            <p><Link href={`/tenders/${encodeURIComponent(tenderId)}/evaluation`}>Open the evaluation</Link></p>
          </>
        );
      })()}
    </section>
  );
}
