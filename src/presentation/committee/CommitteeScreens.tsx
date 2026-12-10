"use client";
import Link from "next/link";
import { DocumentPanel } from "@/presentation/documents/DocumentPanel";
import { Fragment, useMemo, useState, type FormEvent } from "react";
import { api } from "@/presentation/shell/apiClient";
import { isObj, listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import type { BidDto } from "@/presentation/bids/bidView";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, StatusBadge, Table, card, inputStyle, money, td, when } from "@/presentation/shell/ui";
import { AI_NOTICE, type EvaluationDto } from "@/presentation/evaluation/evaluationView";
import {
  ASSIGNMENT_FILTERS, assignmentState, criterionProblems, criterionScoresBody, deadlineText, filterAssignments, formFromScores, previewTechnicalScore,
  type AssignmentFilter, type CriteriaForm, type CriterionDto, type MyAssignmentDto, type MyProgress, type ProgressDto,
} from "./committeeView";

const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;

/** My Assignments (SRS evaluation committee workspace): the member's own tenders, deadline, declaration and progress, with filters. */
export function MyAssignmentsPage() {
  const me = useSession();
  const list = useResource(() => api<unknown>("GET", "/api/committee/assignments"), []);
  const rows = list.state.kind === "ready" ? listOf<MyAssignmentDto>(list.state.data, "assignments") : [];
  const key = rows.map((r) => r.tenderId).join(",");
  const progress = useResource(async () => {
    const out: Record<string, MyProgress> = {};
    for (const r of rows) {
      const p = await api<ProgressDto>("GET", `/api/tenders/${encodeURIComponent(r.tenderId)}/committee-progress`);
      const mine = p.ok ? p.data.members.find((m) => m.evaluatorId === r.evaluatorId) : undefined;
      out[r.tenderId] = mine ? { completed: mine.completed, total: mine.totalBids } : null;
    }
    return { ok: true as const, data: out, message: "" };
  }, [key]);
  const [filter, setFilter] = useState<AssignmentFilter>("All");
  const now = useMemo(() => new Date(), []);
  const prog = progress.state.kind === "ready" ? progress.state.data : {};
  const shown = filterAssignments(rows, prog, filter, now);
  return (
    <Page title="My assignments" intro="The tenders you have been assigned to evaluate. Declare any conflict of interest first; scoring opens once the tender is closed.">
      {list.state.kind === "loading" && <Loading>Loading your assignments…</Loading>}
      {list.state.kind === "signedOut" && <SignedOut next="/committee" />}
      {list.state.kind === "forbidden" && <Alert kind="error">This page is for Evaluation Committee members.</Alert>}
      {list.state.kind === "error" && <Alert kind="error">{list.state.message}</Alert>}
      {list.state.kind === "ready" && (
        <>
          <div role="group" aria-label="Filter assignments" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {ASSIGNMENT_FILTERS.map((f) => <button key={f} type="button" className={f === filter ? "btn btn-primary" : "btn"} aria-pressed={f === filter} onClick={() => setFilter(f)}>{f}</button>)}
          </div>
          {shown.length === 0 ? <Empty>{rows.length === 0 ? "You have no assignments yet. You will be notified when you are assigned." : "No assignments match this filter."}</Empty> : (
            <Table caption="Assignments" head={["Tender", "Tender status", "Deadline", "Your declaration", "Your progress", "Stage", ""]}>
              {shown.map((a) => {
                const p = prog[a.tenderId];
                return (
                  <tr key={a.assignmentId}>
                    <td style={td}>{a.tender.title}</td>
                    <td style={td}><StatusBadge status={a.tender.status} /></td>
                    <td style={td}>{deadlineText(a.evaluationDeadline, now)}</td>
                    <td style={td}>{a.declaration === null ? "Not declared" : a.declaration.hasConflict ? "Conflict declared" : "No conflict"}</td>
                    <td style={td}>{p ? `${p.completed} of ${p.total} bids` : progress.state.kind === "loading" ? "…" : "–"}</td>
                    <td style={td}>{assignmentState(a, p ?? null, now)}</td>
                    <td style={td}><Link href={`/committee/${encodeURIComponent(a.tenderId)}`}>Open</Link></td>
                  </tr>
                );
              })}
            </Table>
          )}
          {me && <p><small>Signed in as {me.fullName}. Your scores stay private until every member has finished.</small></p>}
        </>
      )}
    </Page>
  );
}

const asMethodology = (data: unknown): { method: string; minimumTechnicalScore: number | null; technicalWeight: number | null; financialWeight: number | null; criteria: CriterionDto[] } | null => {
  const m = isObj(data) && isObj(data.methodology) ? data.methodology : null;
  if (!m) return null;
  return { method: String(m.method ?? ""), minimumTechnicalScore: typeof m.minimumTechnicalScore === "number" ? m.minimumTechnicalScore : null, technicalWeight: typeof m.technicalWeight === "number" ? m.technicalWeight : null, financialWeight: typeof m.financialWeight === "number" ? m.financialWeight : null, criteria: Array.isArray(m.criteria) ? (m.criteria as CriterionDto[]) : [] };
};

/** One assignment: details, methodology and criteria, individual evaluation (draft, submit), then the collective stage and deliberation. */
export function AssignmentWorkspacePage({ tenderId }: { tenderId: string }) {
  const me = useSession();
  const t = encodeURIComponent(tenderId);
  const mine = useResource(() => api<unknown>("GET", "/api/committee/assignments"), [tenderId]);
  const method = useResource(() => api<unknown>("GET", `/api/tenders/${t}/evaluation-setup`), [tenderId]);
  const bids = useResource(() => api<unknown>("GET", `/api/bids?tenderId=${t}&limit=100`), [tenderId]);
  const evals = useResource(() => api<unknown>("GET", `/api/evaluations?tenderId=${t}&limit=100`), [tenderId]);
  const progress = useResource(() => api<ProgressDto>("GET", `/api/tenders/${t}/committee-progress`), [tenderId]);
  const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const reloadAll = () => { evals.reload(); progress.reload(); };
  const assignment = mine.state.kind === "ready" ? listOf<MyAssignmentDto>(mine.state.data, "assignments").find((a) => a.tenderId === tenderId) : undefined;
  const meth = method.state.kind === "ready" ? asMethodology(method.state.data) : null;
  const bidRows = bids.state.kind === "ready" ? listOf<BidDto>(bids.state.data, "bids") : [];
  const evaluations = evals.state.kind === "ready" ? listOf<EvaluationDto>(evals.state.data, "evaluations") : [];
  const pr = progress.state.kind === "ready" ? progress.state.data : null;
  const myP = pr?.members.find((m) => m.evaluatorId === me?.userId);
  const now = useMemo(() => new Date(), []);
  const open = assignment !== undefined && assignment.declaration !== null && !assignment.declaration.hasConflict;
  const start = (bidId: string) => { setBusy(true); setMessage(null); void api<{ evaluation: EvaluationDto }>("POST", "/api/evaluations", { bidId }).then((r) => { setBusy(false); if (r.ok) { reloadAll(); setActive(r.data.evaluation.evaluationId); } else setMessage({ kind: "error", text: r.message }); }); };
  const activeEval = evaluations.find((e) => e.evaluationId === active) ?? null;
  return (
    <Page title={assignment ? assignment.tender.title : "Assignment"} intro="Score each bid independently. Your scores are private to you until every member has finished. Results are decision support for a human award decision; nothing here awards anything.">
      <p><Link href="/committee">Back to my assignments</Link></p>
      {mine.state.kind === "signedOut" && <SignedOut next={`/committee/${tenderId}`} />}
      {(mine.state.kind === "forbidden" || (mine.state.kind === "ready" && assignment === undefined)) && <Alert kind="error">You are not assigned to this tender.</Alert>}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {assignment && (
        <>
          <section style={card} aria-label="Assignment details">
            <h2 style={{ marginTop: 0, fontSize: 18 }}>Assignment</h2>
            <p>Tender status: <StatusBadge status={assignment.tender.status} /> · Deadline: {deadlineText(assignment.evaluationDeadline, now)} · Assigned {when(assignment.assignedAt)}</p>
            <p>Conflict-of-interest declaration: {assignment.declaration === null ? <>not made yet. <Link href={`/tenders/${t}/committee`}>Declare now</Link> before you evaluate.</> : assignment.declaration.hasConflict ? "a conflict was declared, so you are not counted and cannot evaluate this tender." : "no conflict declared."}</p>
            {myP && pr && <p>Your progress: <strong>{myP.completed} of {myP.totalBids}</strong> bids submitted{myP.inProgress > 0 ? `, ${myP.inProgress} in draft` : ""}. {pr.collectiveReady ? (pr.reportSubmitted ? "Every member finished and evaluation report was submitted. Admin can assign an approval broker." : "Every member has finished. Submit the evaluation report next.") : "Waiting for the other members."}</p>}
            <p><Link href={`/tenders/${t}/analysis`}>Open AI-assisted analysis</Link> (advisory only) · <Link href={`/tenders/${t}/evaluation`}>Results and report</Link></p>
          </section>

          {meth && (
            <section style={{ ...card, marginTop: 16 }} aria-label="Evaluation methodology">
              <h2 style={{ marginTop: 0, fontSize: 18 }}>Methodology</h2>
              <p>{meth.method === "WeightedTechnicalFinancial" ? `Weighted technical and financial score (${meth.technicalWeight ?? "?"}% technical, ${meth.financialWeight ?? "?"}% financial).` : "Lowest evaluated price among qualified bids."}{meth.minimumTechnicalScore !== null ? ` Minimum technical score: ${meth.minimumTechnicalScore}.` : ""}</p>
              {meth.criteria.length === 0 ? <p><small>This tender has no scoring criteria: give one technical score from 0 to 100.</small></p> : (
                <Table caption="Scoring criteria" head={["Criterion", "Weight", "Max score", "Guidance"]}>
                  {meth.criteria.map((c) => <tr key={c.criterionId}><td style={td}>{c.name}</td><td style={td}>{c.weight}%</td><td style={td}>{c.maxScore}</td><td style={td}>{c.guidance || c.description || "–"}</td></tr>)}
                </Table>
              )}
            </section>
          )}

          <section style={{ ...card, marginTop: 16 }} aria-label="Tender documents">
            <h2 style={{ marginTop: 0, fontSize: 18 }}>Tender documents</h2>
            <p><small>Specifications, terms and attachments published with this tender. Read them before you score.</small></p>
            <DocumentPanel entityType="tender" entityId={tenderId} embedded />
          </section>

          <h2>Your evaluations</h2>
          {!open && <Alert kind="info">Scoring opens after you declare no conflict of interest.</Alert>}
          {assignment.tender.status !== "Closed" && assignment.tender.status !== "Awarded" && <Alert kind="info">Bids are sealed until the tender closes.</Alert>}
          {bids.state.kind === "loading" && <Loading>Loading bids…</Loading>}
          {bids.state.kind === "ready" && bidRows.length === 0 && <Empty>No bids are available for evaluation.</Empty>}
          {bidRows.length > 0 && (
            <Table caption="Bids" head={["Bid", "Amount", "Your evaluation", ""]}>
              {bidRows.map((b) => {
                const ev = evaluations.find((x) => x.bidId === b.bidId && x.evaluatorId === me?.userId);
                return (
                  <Fragment key={b.bidId}>
                  <tr>
                    <td style={td}><Link href={`/bids/${encodeURIComponent(b.bidId)}`}>{b.bidId.slice(0, 8)}</Link></td>
                    <td style={td}>{money(b.financialProposal)}</td>
                    <td style={td}>{ev ? <><StatusBadge status={ev.evaluationStatus === "Completed" ? "Submitted" : ev.evaluationStatus === "Pending" ? "Draft" : "Draft saved"} />{ev.technicalScore !== null ? ` technical ${ev.technicalScore}` : ""}</> : "Not started"}</td>
                    <td style={td}>{!ev && <Btn disabled={busy || !open} onClick={() => start(b.bidId)}>Start evaluation</Btn>}{ev && ev.evaluationStatus !== "Completed" && <Btn disabled={busy} onClick={() => setActive(ev.evaluationId)}>{ev.evaluationStatus === "Pending" ? "Open draft" : "Continue draft"}</Btn>}{ev && ev.evaluationStatus === "Completed" && <Btn onClick={() => setActive(ev.evaluationId)}>View</Btn>}</td>
                  </tr>
                  <tr><td colSpan={4} style={td}><details><summary>Read this bid: proposal and attached documents</summary><p style={{ whiteSpace: "pre-wrap" }}>{b.technicalProposal}</p><DocumentPanel entityType="bid" entityId={b.bidId} embedded /></details></td></tr>
                  </Fragment>
                );
              })}
            </Table>
          )}
          {activeEval && meth && <Scorer key={activeEval.evaluationId} evaluation={activeEval} criteria={meth.criteria} weighted={meth.method === "WeightedTechnicalFinancial"} onClose={() => setActive(null)} onChanged={(text) => { setMessage({ kind: "success", text }); reloadAll(); }} />}

          <h2>Collective evaluation</h2>
          {pr?.collectiveReady ? <CollectivePanel tenderId={tenderId} reportSubmitted={pr.reportSubmitted} /> : <Alert kind="info">The collective evaluation opens when every counted member has submitted every bid. You will be notified.</Alert>}
          <p><small>{AI_NOTICE}</small></p>
        </>
      )}
    </Page>
  );
}

/** Criterion-by-criterion scoring with comments and evidence references. A draft can be saved any time; submitting is final. */
function Scorer({ evaluation, criteria, weighted, onClose, onChanged }: { evaluation: EvaluationDto; criteria: CriterionDto[]; weighted: boolean; onClose: () => void; onChanged: (text: string) => void }) {
  const readOnly = evaluation.evaluationStatus === "Completed";
  const [form, setForm] = useState<CriteriaForm>(() => formFromScores(criteria, evaluation.criterionScores ?? []));
  const [technical, setTechnical] = useState(evaluation.technicalScore === null ? "" : String(evaluation.technicalScore));
  const [financial, setFinancial] = useState(evaluation.financialScore === null ? "" : String(evaluation.financialScore));
  const [compliance, setCompliance] = useState(evaluation.complianceResult ?? "");
  const [comments, setComments] = useState(evaluation.comments);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const hasCriteria = criteria.length > 0;
  const preview = previewTechnicalScore(criteria, form);
  const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const problems = (final: boolean) => {
    const p = hasCriteria ? criterionProblems(criteria, form, final) : {};
    if (!hasCriteria && (final || technical.trim() !== "")) { const n = num(technical); if (n === null || n < 0 || n > 100) p.technical = "Enter a score from 0 to 100."; }
    if (weighted && (final || financial.trim() !== "")) { const n = num(financial); if (n === null || n < 0 || n > 100) p.financial = "Enter a score from 0 to 100."; }
    if (final && compliance !== "Compliant" && compliance !== "NonCompliant") p.compliance = "Choose a compliance result.";
    return p;
  };
  const body = () => ({
    ...(hasCriteria ? { criterionScores: criterionScoresBody(criteria, form) } : technical.trim() !== "" ? { technicalScore: Number(technical) } : {}),
    ...(weighted && financial.trim() !== "" ? { financialScore: Number(financial) } : {}),
    ...(compliance !== "" ? { complianceResult: compliance } : {}),
    ...(comments.trim() !== "" ? { comments: comments.trim() } : {}),
  });
  const save = async (final: boolean): Promise<boolean> => {
    const p = problems(final); setErrors(p);
    if (Object.keys(p).length > 0) { setMessage({ kind: "error", text: "Please fix the highlighted fields." }); return false; }
    const b: Record<string, unknown> = body();
    if (Array.isArray(b.criterionScores) && b.criterionScores.length === 0) delete b.criterionScores; // the API takes 1 to 20 entries
    if (Object.keys(b).length === 0) return true; // nothing entered yet, so nothing to save
    const r = await api("PATCH", `/api/evaluations/${encodeURIComponent(evaluation.evaluationId)}`, b);
    if (!r.ok) { setMessage({ kind: "error", text: r.message }); return false; }
    return true;
  };
  const saveDraft = (e: FormEvent) => { e.preventDefault(); if (busy) return; setBusy(true); setMessage(null); void save(false).then((ok) => { setBusy(false); if (ok) onChanged("Draft saved. You can come back and continue later."); }); };
  const submit = () => { setBusy(true); setMessage(null); void save(true).then(async (ok) => { if (!ok) { setBusy(false); setConfirm(false); return; } const r = await api("POST", `/api/evaluations/${encodeURIComponent(evaluation.evaluationId)}/complete`, {}); setBusy(false); setConfirm(false); if (r.ok) { onChanged("Evaluation submitted."); onClose(); } else setMessage({ kind: "error", text: r.message }); }); };
  return (
    <form onSubmit={saveDraft} noValidate style={{ ...card, marginTop: 16 }} aria-label="Evaluation workspace">
      <h2 style={{ marginTop: 0, fontSize: 18 }}>{readOnly ? "Submitted evaluation" : "Evaluate"} bid {evaluation.bidId.slice(0, 8)}</h2>
      {readOnly && <Alert kind="info">This evaluation was submitted and can no longer be changed.</Alert>}
      {hasCriteria ? criteria.map((c) => {
        const f = form[c.criterionId] ?? { score: "", comment: "", evidenceReference: "" };
        const set = (patch: Partial<typeof f>) => setForm({ ...form, [c.criterionId]: { ...f, ...patch } });
        return (
          <fieldset key={c.criterionId} style={{ border: "1px solid var(--border)", borderRadius: 8, marginBottom: 12, padding: 12 }}>
            <legend>{c.name} ({c.weight}% · max {c.maxScore})</legend>
            {c.guidance && <p><small>Guidance: {c.guidance}</small></p>}
            <Field label={`Score (0–${c.maxScore})`} id={`cs-${c.criterionId}`} error={errors[c.criterionId]}><input id={`cs-${c.criterionId}`} inputMode="decimal" value={f.score} disabled={readOnly} onChange={(e) => set({ score: e.target.value })} style={inputStyle} /></Field>
            <Field label="Comment (optional)" id={`cc-${c.criterionId}`}><textarea id={`cc-${c.criterionId}`} rows={2} value={f.comment} disabled={readOnly} maxLength={1000} onChange={(e) => set({ comment: e.target.value })} style={inputStyle} /></Field>
            <Field label="Evidence reference (optional)" id={`ce-${c.criterionId}`} hint="Where in the bid you found it, for example “Technical proposal, section 3”."><input id={`ce-${c.criterionId}`} value={f.evidenceReference} disabled={readOnly} maxLength={300} onChange={(e) => set({ evidenceReference: e.target.value })} style={inputStyle} /></Field>
          </fieldset>
        );
      }) : <Field label="Technical score (0–100)" id="ts" error={errors.technical}><input id="ts" inputMode="decimal" value={technical} disabled={readOnly} onChange={(e) => setTechnical(e.target.value)} style={inputStyle} /></Field>}
      {hasCriteria && <p aria-live="polite"><strong>Technical score (calculated from the weights):</strong> {preview === null ? "shown once every criterion is scored" : preview}</p>}
      {weighted && <Field label="Financial score (0–100)" id="fs" error={errors.financial}><input id="fs" inputMode="decimal" value={financial} disabled={readOnly} onChange={(e) => setFinancial(e.target.value)} style={inputStyle} /></Field>}
      <Field label="Compliance" id="cr" error={errors.compliance}><select id="cr" value={compliance} disabled={readOnly} onChange={(e) => setCompliance(e.target.value)} style={inputStyle}><option value="">Choose…</option><option>Compliant</option><option>NonCompliant</option></select></Field>
      <Field label="Overall comments (optional)" id="cm"><textarea id="cm" rows={3} value={comments} disabled={readOnly} onChange={(e) => setComments(e.target.value)} style={inputStyle} /></Field>
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {!readOnly && <Btn type="submit" disabled={busy}>Save draft</Btn>}
        {!readOnly && <Btn kind="primary" disabled={busy} onClick={() => { const p = problems(true); setErrors(p); if (Object.keys(p).length === 0) setConfirm(true); else setMessage({ kind: "error", text: "Score every criterion and choose a compliance result before submitting." }); }}>Submit evaluation</Btn>}
        <Btn onClick={onClose}>Close</Btn>
      </div>
      {confirm && <ConfirmDialog title="Submit this evaluation?" body="Once submitted, your scores are final and cannot be changed. They stay private until every member has finished." confirmLabel="Submit" busy={busy} onCancel={() => setConfirm(false)} onConfirm={submit} />}
    </form>
  );
}

interface CollectiveBid {
  bidId: string; evaluatedPrice: number; meanTechnicalScore: number | null; meanFinancialScore: number | null; meanTotalScore: number | null; qualified: boolean | null; rank: number | null; tied: boolean;
  criteria: Array<{ criterionId: string | null; name: string; weight: number | null; maxScore: number; mean: number | null; min: number | null; max: number | null; spread: number | null; discrepancy: boolean; scores: Array<{ evaluatorId: string; score: number; comment: string; evidenceReference: string }> }>;
}
interface DeliberationDto { recordId: string; kind: string; note: string; bidId: string | null; criterionId: string | null; recordedBy: string; recordedAt: string }

/** Collective stage: supplier comparison, ranking per the methodology, flagged discrepancies and the committee's discussion log. */
function CollectivePanel({ tenderId, reportSubmitted }: { tenderId: string; reportSubmitted: boolean }) {
  const t = encodeURIComponent(tenderId);
  const summary = useResource(() => api<unknown>("GET", `/api/tenders/${t}/collective-evaluation`), [tenderId]);
  const log = useResource(() => api<unknown>("GET", `/api/tenders/${t}/deliberations`), [tenderId]);
  const [kind, setKind] = useState("Deliberation note");
  const [note, setNote] = useState("");
  const [about, setAbout] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  if (summary.state.kind === "loading") return <Loading>Loading the collective evaluation…</Loading>;
  if (summary.state.kind !== "ready") return <Alert kind="error">{summary.state.kind === "error" ? summary.state.message : "The collective evaluation is not available to you."}</Alert>;
  const d = summary.state.data;
  const bids = isObj(d) && Array.isArray(d.bids) ? (d.bids as CollectiveBid[]) : [];
  const aggregation = isObj(d) && typeof d.aggregation === "string" ? d.aggregation : "";
  const records = log.state.kind === "ready" ? listOf<DeliberationDto>(log.state.data, "records") : [];
  const post = (e: FormEvent) => {
    e.preventDefault();
    if (busy || note.trim() === "") return;
    const [bidId, criterionId] = about === "" ? [null, null] : (about.split("|") as [string, string | undefined]);
    setBusy(true); setMessage(null);
    void api("POST", `/api/tenders/${t}/deliberations`, { kind, note: note.trim(), bidId, criterionId: criterionId || null }).then((r) => { setBusy(false); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) { setNote(""); log.reload(); } });
  };
  const flagged = bids.flatMap((b) => b.criteria.filter((c) => c.discrepancy).map((c) => ({ bid: b, c })));
  return (
    <>
      <p><small>{aggregation} The system never substitutes another method, and the ranking is not an award.</small></p>
      <Table caption="Supplier comparison and ranking (computed from submitted evaluations; a tie is not a decision)" head={["Rank", "Bid", "Price", "Technical (mean)", "Financial (mean)", "Total (mean)", "Qualified"]}>
        {bids.map((b) => <tr key={b.bidId}><td style={td}>{b.rank ?? "–"}{b.tied ? " (tied)" : ""}</td><td style={td}>{b.bidId.slice(0, 8)}</td><td style={td}>{money(b.evaluatedPrice)}</td><td style={td}>{b.meanTechnicalScore?.toFixed(2) ?? ""}</td><td style={td}>{b.meanFinancialScore?.toFixed(2) ?? ""}</td><td style={td}>{b.meanTotalScore?.toFixed(2) ?? ""}</td><td style={td}>{b.qualified === null ? "" : b.qualified ? "Yes" : "No"}</td></tr>)}
      </Table>
      {flagged.length > 0 ? <Alert kind="info">{flagged.length} score difference{flagged.length === 1 ? " is" : "s are"} flagged for discussion (members differ by more than 30% of the maximum). Flagging changes no score; original scores are always kept.</Alert> : <p><small>No large score differences were found.</small></p>}
      {bids.map((b) => (
        <details key={b.bidId} style={{ marginBottom: 8 }}>
          <summary>Bid {b.bidId.slice(0, 8)}: scores by criterion</summary>
          <Table caption={`Bid ${b.bidId.slice(0, 8)} criteria`} head={["Criterion", "Mean", "Lowest", "Highest", "Members' scores (comment, evidence)", ""]}>
            {b.criteria.map((c) => (
              <tr key={c.criterionId ?? "technical"}>
                <td style={td}>{c.name}{c.weight !== null ? ` (${c.weight}%)` : ""}</td><td style={td}>{c.mean?.toFixed(2)}</td><td style={td}>{c.min}</td><td style={td}>{c.max}</td>
                <td style={td}>{c.scores.map((s, i) => <div key={i}>#{i + 1}: <strong>{s.score}</strong>{s.comment ? ` “${s.comment}”` : ""}{s.evidenceReference ? ` [${s.evidenceReference}]` : ""}</div>)}</td>
                <td style={td}>{c.discrepancy && <StatusBadge status="Review" />}</td>
              </tr>
            ))}
          </Table>
        </details>
      ))}
      <h3>Deliberation log</h3>
      <p><small>Record what the committee discussed. Nobody has to agree, and nothing here changes a score or the ranking.</small></p>
      {records.length === 0 ? <Empty>No deliberation recorded yet.</Empty> : <ul>{records.map((r) => <li key={r.recordId}><strong>{r.kind}</strong> · {when(r.recordedAt)}{r.bidId ? ` · bid ${r.bidId.slice(0, 8)}` : ""}: {r.note}</li>)}</ul>}
      {reportSubmitted ? <Alert kind="info">The report was submitted, so the deliberation log is closed.</Alert> : (
        <form onSubmit={post} noValidate style={{ ...card, maxWidth: 560 }} aria-label="Record a deliberation">
          <Field label="Type" id="dk"><select id="dk" value={kind} onChange={(e) => setKind(e.target.value)} style={inputStyle}><option>Deliberation note</option><option>Discrepancy review</option></select></Field>
          <Field label="About (optional)" id="da"><select id="da" value={about} onChange={(e) => setAbout(e.target.value)} style={inputStyle}><option value="">The tender in general</option>{bids.map((b) => <option key={b.bidId} value={b.bidId}>Bid {b.bidId.slice(0, 8)}</option>)}{flagged.map(({ bid, c }) => c.criterionId !== null && <option key={`${bid.bidId}|${c.criterionId}`} value={`${bid.bidId}|${c.criterionId}`}>Bid {bid.bidId.slice(0, 8)}: {c.name}</option>)}</select></Field>
          <Field label="Note" id="dn" hint="Up to 2000 characters."><textarea id="dn" rows={3} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} style={inputStyle} /></Field>
          {message && <Alert kind={message.kind}>{message.text}</Alert>}
          <Btn type="submit" kind="primary" disabled={busy || note.trim() === ""}>Add to the log</Btn>
        </form>
      )}
    </>
  );
}
