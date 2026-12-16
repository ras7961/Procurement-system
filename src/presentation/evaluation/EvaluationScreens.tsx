"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api } from "@/presentation/shell/apiClient";
import { isObj, listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import type { BidDto } from "@/presentation/bids/bidView";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, StatusBadge, Table, card, inputStyle, money, td, when } from "@/presentation/shell/ui";
import { criteriaRowsBody, criteriaRowsProblem, emptyCriterionRow, type CriterionRow } from "@/presentation/committee/committeeView";
import { AI_NOTICE, ANALYSIS_TYPES, MAX_FOLLOW_UPS, QUESTION_MAX, formFromEvaluation, questionProblem, sourceLabel, type Finding, isOpenEvaluation, scoreBody, scoreProblems, sortFindings, type AnalysisDto, type AssignmentDto, type EvaluationDto, type ScoreForm } from "./evaluationView";

const SignedOut = ({ next }: { next: string }) => <Alert kind="error">Please <Link href={`/login?next=${next}`}>sign in</Link> to continue.</Alert>;
const Back = ({ tenderId }: { tenderId: string }) => <p><Link href={`/tenders/${encodeURIComponent(tenderId)}`}>Back to the tender</Link></p>;

/** AI-Assisted Analysis (SRS Figure 29): request an analysis and read the results, always labelled as decision support. Nothing here decides anything. */
export function AnalysisPage({ tenderId }: { tenderId: string }) {
  const list = useResource(() => api<unknown>("GET", `/api/tenders/${encodeURIComponent(tenderId)}/ai-analyses?limit=20`), [tenderId]);
  const bids = useResource(() => api<unknown>("GET", `/api/bids?tenderId=${encodeURIComponent(tenderId)}&limit=100`), [tenderId]);
  const [type, setType] = useState<string>(ANALYSIS_TYPES[0]);
  const [bidId, setBidId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const run = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setMessage(null);
    void api("POST", `/api/tenders/${encodeURIComponent(tenderId)}/ai-analyses`, { analysisType: type, ...(bidId ? { bidId } : {}) }).then((r) => { setBusy(false); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) list.reload(); });
  };
  return (
    <Page title="AI-assisted analysis" intro={AI_NOTICE}>
      <Back tenderId={tenderId} />
      {list.state.kind === "signedOut" && <SignedOut next={`/tenders/${tenderId}/analysis`} />}
      {list.state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      <form onSubmit={run} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <Field label="Analysis type" id="atype"><select id="atype" value={type} onChange={(e) => setType(e.target.value)} style={inputStyle}>{ANALYSIS_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Bid (optional)" id="abid"><select id="abid" value={bidId} onChange={(e) => setBidId(e.target.value)} style={inputStyle}><option value="">Whole tender</option>{bids.state.kind === "ready" && listOf<BidDto>(bids.state.data, "bids").map((b) => <option key={b.bidId} value={b.bidId}>Bid {b.bidId.slice(0, 8)} ({b.status})</option>)}</select></Field>
        <Btn type="submit" kind="primary" disabled={busy}>{busy ? "Analysing… this can take a while" : "Run analysis"}</Btn>
      </form>
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {list.state.kind === "loading" && <Loading>Loading analyses…</Loading>}
      {list.state.kind === "error" && <Alert kind="error">{list.state.message}</Alert>}
      {list.state.kind === "ready" && (() => {
        const rows = listOf<AnalysisDto>(list.state.data, "analyses");
        return rows.length === 0 ? <Empty>No analyses yet.</Empty> : rows.map((a) => <AnalysisCard key={a.analysisId} a={a} onAsked={list.reload} />);
      })()}
    </Page>
  );
}

const FindingList = ({ items }: { items: Finding[] }) => (
  <ul className="findings">{sortFindings(items).map((f, i) => <li key={i} className={`finding finding-${f.severity}`}><span><strong className={`sev sev-${f.severity}`}>{f.severity}</strong> · {f.category}: {f.statement}</span>{f.sources.length > 0 && <small> (sources: {f.sources.map(sourceLabel).join("; ")})</small>}</li>)}</ul>
);

interface AnalysisAmharic {
  summary: string | null;
  recommendation: string | null;
  observations: string[];
  followUps: Array<{ followUpId: string; answer: string }>;
  notice: string;
}

/** One analysis: facts the system computed, the model's observations, and follow-up questions (Stage 12). Everything is labelled as decision support. */
function AnalysisCard({ a, onAsked }: { a: AnalysisDto; onAsked: () => void }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [amharic, setAmharic] = useState<AnalysisAmharic | null>(null);
  const [showAmharic, setShowAmharic] = useState(false);
  const [trBusy, setTrBusy] = useState(false);
  const [trError, setTrError] = useState<string | null>(null);
  const problem = questionProblem(question);
  const followUps = a.followUps ?? [];
  const toggleTranslation = () => {
    if (trBusy) return;
    if (amharic) { setShowAmharic(!showAmharic); return; }
    setTrBusy(true); setTrError(null);
    void api<{ translation: AnalysisAmharic }>("POST", `/api/ai-analyses/${encodeURIComponent(a.analysisId)}/translate`).then((r) => {
      setTrBusy(false);
      if (r.ok) { setAmharic(r.data.translation); setShowAmharic(true); }
      else setTrError(r.message);
    });
  };
  const translated = showAmharic ? amharic : null;
  const summary = translated ? translated.summary : a.summary;
  const recommendation = translated ? translated.recommendation : a.recommendation;
  const observations = translated ? a.aiObservations.map((o, i) => ({ ...o, statement: translated.observations[i] || o.statement })) : a.aiObservations;
  const answerFor = (followUpId: string, fallback: string) => translated ? (translated.followUps.find((x) => x.followUpId === followUpId)?.answer ?? fallback) : fallback;
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (busy || problem) return;
    setBusy(true); setMessage(null);
    void api("POST", `/api/ai-analyses/${encodeURIComponent(a.analysisId)}/follow-ups`, { question: question.trim() }).then((r) => {
      setBusy(false);
      setMessage({ kind: r.ok ? "success" : "error", text: r.message });
      if (r.ok) { setQuestion(""); onAsked(); }
    });
  };
  return (
    <section className="analysis" aria-label={a.analysisType}>
      <header className="analysis-head">
        <h2><span className="ai-chip">AI</span>{a.analysisType} {a.riskLevel && <StatusBadge status={`Risk: ${a.riskLevel}`} />}</h2>
        <p className="analysis-meta"><small>AI-generated · {a.modelName ?? "model unknown"} · confidence {a.confidenceScore ?? "n/a"} · {when(a.analysisDate)}</small></p>
        <div className="translate-row">
          <button type="button" className="translate-toggle" onClick={toggleTranslation} disabled={trBusy} aria-pressed={showAmharic}>
            {trBusy ? "Translating…" : showAmharic ? "English" : "አማርኛ"}
          </button>
          {showAmharic && amharic && <span className="translate-note">AI translation · English original authoritative</span>}
          {trError && <span className="chat-problem" role="alert">{trError}</span>}
        </div>
      </header>
      <div className="analysis-body">
        {a.status === "Failed" && <Alert kind="error">{a.failureCode === "AI_CONTEXT_TOO_LARGE" ? "The documents contain more information than the AI can process at once. Reduce the documents or try a smaller request." : `This analysis did not complete (${a.failureCode ?? "unknown reason"}). Run it again.`}</Alert>}
        {summary && <p className="analysis-summary" lang={translated ? "am" : undefined}>{summary}</p>}
        {(a.extractedFacts.length > 0 || observations.length > 0) && (
          <div className="analysis-columns">
            {a.extractedFacts.length > 0 && <div className="finding-group facts"><h3>Facts computed by the system</h3><FindingList items={a.extractedFacts} /></div>}
            {observations.length > 0 && <div className="finding-group observations" lang={translated ? "am" : undefined}><h3>AI observations</h3><FindingList items={observations} /></div>}
          </div>
        )}
        {a.discardedFindings > 0 && <p><small>{a.discardedFindings} AI statement{a.discardedFindings === 1 ? " was" : "s were"} discarded because they cited no real source.</small></p>}
        {recommendation && <p className="recommendation" lang={translated ? "am" : undefined}><strong>Recommendation (for human review):</strong> {recommendation}</p>}
      </div>
      {a.status === "Completed" && (
        <div className="followups" aria-label="Follow-up questions">
          <h3>Follow-up questions</h3>
          {followUps.length === 0 && <p><small>No follow-up questions yet.</small></p>}
          {followUps.map((f) => (
            <div key={f.followUpId} className="chat">
              <p className="bubble bubble-q"><strong>Q:</strong> {f.question}</p>
              <div className="bubble bubble-a" lang={translated ? "am" : undefined}>
                <p style={{ whiteSpace: "pre-wrap" }}><strong>A (AI-generated):</strong> {answerFor(f.followUpId, f.answer)}</p>
                {f.observations.length > 0 && <FindingList items={f.observations} />}
                <p><small>{f.modelName} · {when(f.askedAt)}</small></p>
              </div>
            </div>
          ))}
          {followUps.length >= MAX_FOLLOW_UPS ? <p><small>The limit of {MAX_FOLLOW_UPS} follow-up questions for this analysis has been reached.</small></p> : (
            <form onSubmit={ask} noValidate aria-label="Ask a follow-up question">
              <Field label="Ask about this analysis" id={`fq-${a.analysisId}`} hint="The AI answers only from the tender and bid texts. It cannot rank, score or award." error={question !== "" ? problem : null}>
                <textarea id={`fq-${a.analysisId}`} rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} style={inputStyle} maxLength={QUESTION_MAX + 50} />
              </Field>
              <Btn type="submit" kind="primary" disabled={busy || problem !== null}>{busy ? "Asking… this can take a while" : "Ask"}</Btn>
              {message && <Alert kind={message.kind}>{message.text}</Alert>}
            </form>
          )}
        </div>
      )}
    </section>
  );
}

/** Committee assignment (Broker / Administrator assign; the server enforces eligibility) and the member's own conflict-of-interest declaration. */
export function CommitteePage({ tenderId }: { tenderId: string }) {
  const me = useSession();
  // Administrators and the tender's Broker read the whole committee; a Committee member reads only their own assignment (the server refuses the rest).
  const own = me?.roleName === "Evaluation Committee";
  const { state: fetched, reload } = useResource(() => own
    ? api<{ assignments: Array<AssignmentDto & { tender: { tenderId: string } }> }>("GET", "/api/committee/assignments").then((r) => (r.ok ? { ...r, data: { assignments: r.data.assignments.filter((a) => a.tender.tenderId === tenderId) } } : r))
    : api<unknown>("GET", `/api/tenders/${encodeURIComponent(tenderId)}/committee`), [tenderId, own]);
  const state = me === undefined ? ({ kind: "loading" } as const) : fetched;
  const [evaluatorEmail, setEvaluatorEmail] = useState("");
  const [remove, setRemove] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const done = (r: { ok: boolean; message: string }) => { setBusy(false); setRemove(null); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) reload(); };
  const manage = me?.roleName === "Procurement Broker" || me?.roleName === "Administrator";
  const base = `/api/tenders/${encodeURIComponent(tenderId)}/committee`;
  return (
    <Page title="Evaluation committee" intro="Members must declare any conflict of interest. A member with a conflict is not counted and cannot evaluate.">
      <Back tenderId={tenderId} />
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <SignedOut next={`/tenders/${tenderId}/committee`} />}
      {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<AssignmentDto>(state.data, "assignments");
        const counted = isObj(state.data) && typeof state.data.countedMembers === "number" ? state.data.countedMembers : 0;
        const required = isObj(state.data) && typeof state.data.requiredMembers === "number" ? state.data.requiredMembers : 0;
        const mine = rows.find((a) => a.evaluatorId === me?.userId && a.status === "Active");
        return (
          <>
            {!own && <p>{counted} counted member(s); {required} required.</p>}
            {rows.length === 0 ? <Empty>No members assigned.</Empty> : (
              <Table caption="Committee members" head={["Member", "Status", "Declaration", "Assigned", "Evaluation deadline", ""]}>
                {rows.map((a) => <tr key={a.assignmentId}><td style={td}>{a.evaluatorId === me?.userId ? "You" : a.evaluatorId}</td><td style={td}><StatusBadge status={a.status} /></td><td style={td}>{a.declaration ? (a.declaration.hasConflict ? "Conflict declared" : "No conflict") : "Not declared"}</td><td style={td}>{when(a.assignedAt)}</td><td style={td}><DeadlineCell a={a} editable={me?.roleName === "Administrator" && a.status === "Active"} base={base} onSaved={reload} /></td><td style={td}>{manage && a.status === "Active" && <Btn kind="danger" onClick={() => setRemove(a.evaluatorId)} disabled={busy}>Remove</Btn>}</td></tr>)}
              </Table>
            )}
            {mine && !mine.declaration && (
              <section style={{ ...card, marginTop: 16, maxWidth: 560 }} aria-label="Declaration">
                <h2 style={{ marginTop: 0, fontSize: 18 }}>Conflict-of-interest declaration</h2>
                <p data-testid="conflict-note" style={{ marginTop: 0 }}><strong>Why this is required:</strong> public procurement must be impartial. Before you score any bid you confirm whether you have a personal, financial or family interest in this tender or any bidder. If you declare a conflict, you are removed from the counted evaluators so that it cannot influence the result. If you have none, tick nothing and submit; scoring opens once every required member has declared.</p>
                <label><input type="checkbox" checked={conflict} onChange={(e) => setConflict(e.target.checked)} /> I have a conflict of interest with this tender or its bidders</label>
                {conflict && <Field label="Details" id="cdetails"><textarea id="cdetails" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} style={inputStyle} /></Field>}
                <p><small>A declaration cannot be changed afterwards.</small></p>
                <Btn kind="primary" disabled={busy || (conflict && details.trim() === "")} onClick={() => { setBusy(true); void api("POST", `${base}/declaration`, { hasConflict: conflict, ...(conflict ? { details: details.trim() } : {}) }).then(done); }}>Submit declaration</Btn>
              </section>
            )}
            {manage && (
              <form onSubmit={(e) => { e.preventDefault(); if (busy || evaluatorEmail.trim() === "") return; setBusy(true); void api("POST", base, { evaluatorEmail: evaluatorEmail.trim() }).then((r) => { done(r); if (r.ok) setEvaluatorEmail(""); }); }} style={{ marginTop: 16, maxWidth: 480 }}>
                <Field label="Assign a member (Evaluation Committee email)" id="evaluatorEmail"><input id="evaluatorEmail" type="email" value={evaluatorEmail} onChange={(e) => setEvaluatorEmail(e.target.value)} style={inputStyle} /></Field>
                <Btn type="submit" disabled={busy || evaluatorEmail.trim() === ""}>Assign</Btn>
              </form>
            )}
            {remove && <ConfirmDialog title="Remove this member?" body="The member loses access to this tender's bids and evaluations." confirmLabel="Remove" busy={busy} onCancel={() => setRemove(null)} onConfirm={() => { setBusy(true); void api("DELETE", `${base}/${encodeURIComponent(remove)}`).then(done); }} />}
          </>
        );
      })()}
    </Page>
  );
}

/** Stage 10.3A: the member's evaluation deadline. Only the Administrator can set or clear it (the server enforces this); others only read it. */
function DeadlineCell({ a, editable, base, onSaved }: { a: AssignmentDto; editable: boolean; base: string; onSaved: () => void }) {
  const current = a.evaluationDeadline ? a.evaluationDeadline.slice(0, 10) : "";
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!editable) return <>{current || "None"}</>;
  const save = (clear: boolean) => {
    setBusy(true); setError(null);
    void api("PATCH", `${base}/${encodeURIComponent(a.evaluatorId)}`, { deadline: clear || value === "" ? null : new Date(`${value}T23:59:59Z`).toISOString() }).then((r) => { setBusy(false); if (r.ok) { if (clear) setValue(""); onSaved(); } else setError(r.message); });
  };
  return (
    <div>
      <input type="date" aria-label={`Evaluation deadline for ${a.evaluatorId}`} value={value} onChange={(e) => setValue(e.target.value)} style={inputStyle} />
      <Btn disabled={busy || value === current} onClick={() => save(false)}>Set</Btn>{current && <Btn disabled={busy} onClick={() => save(true)}>Clear</Btn>}
      {error && <small role="alert"> {error}</small>}
    </div>
  );
}

/** Bid Evaluation (SRS Figure 28): bids of the tender, the member's evaluations, scoring (technical + financial + compliance), completion (confirmed) and results. */
export function EvaluationPage({ tenderId }: { tenderId: string }) {
  const me = useSession();
  const bids = useResource(() => api<unknown>("GET", `/api/bids?tenderId=${encodeURIComponent(tenderId)}&limit=100`), [tenderId]);
  const evals = useResource(() => api<unknown>("GET", `/api/evaluations?tenderId=${encodeURIComponent(tenderId)}&limit=100`), [tenderId]);
  const results = useResource(() => api<unknown>("GET", `/api/tenders/${encodeURIComponent(tenderId)}/evaluation-results`), [tenderId]);
  const setup = useResource(() => api<unknown>("GET", `/api/tenders/${encodeURIComponent(tenderId)}/evaluation-setup`), [tenderId]);
  const methodology = setup.state.kind === "ready" && isObj(setup.state.data) && isObj(setup.state.data.methodology) ? setup.state.data.methodology : null;
  const weighted = methodology?.method === "WeightedTechnicalFinancial";
  const hasCriteria = Array.isArray(methodology?.criteria) && (methodology?.criteria as unknown[]).length > 0;
  const [editing, setEditing] = useState<EvaluationDto | null>(null);
  const [f, setF] = useState<ScoreForm>({ technicalScore: "", financialScore: "", complianceResult: "", comments: "" });
  const [errors, setErrors] = useState<ReturnType<typeof scoreProblems>>({});
  const [completing, setCompleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const reloadAll = () => { evals.reload(); results.reload(); };
  const done = (r: { ok: boolean; message: string }) => { setBusy(false); setCompleting(null); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) { setEditing(null); reloadAll(); } };
  const isMember = me?.roleName === "Evaluation Committee";
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !editing) return;
    const p = scoreProblems(f, weighted); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("PATCH", `/api/evaluations/${encodeURIComponent(editing.evaluationId)}`, scoreBody(f, weighted)).then(done);
  };
  const [reportBid, setReportBid] = useState("");
  const [summary, setSummary] = useState("");
  const [reportError, setReportError] = useState<string | null>(null);
  const [method, setMethod] = useState({ procurementType: "Goods", minimumTechnicalScore: "", technicalWeight: "", financialWeight: "" });
  const [criteriaRows, setCriteriaRows] = useState<CriterionRow[]>([]);
  const [criteriaError, setCriteriaError] = useState<string | null>(null);
  const submitReport = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (summary.trim() === "") { setReportError("Enter a summary."); return; }
    setReportError(null); setBusy(true);
    void api("POST", `/api/tenders/${encodeURIComponent(tenderId)}/evaluation-report`, { recommendedBidId: reportBid === "" ? null : reportBid, summary: summary.trim() }).then((r) => { done(r); if (r.ok) setSummary(""); });
  };
  const saveMethod = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const n = (v: string) => (v.trim() === "" ? null : Number(v));
    const problem = criteriaRowsProblem(criteriaRows);
    setCriteriaError(problem);
    if (problem) return;
    setBusy(true);
    void api("PUT", `/api/tenders/${encodeURIComponent(tenderId)}/evaluation-setup`, { procurementType: method.procurementType, minimumTechnicalScore: n(method.minimumTechnicalScore), technicalWeight: n(method.technicalWeight), financialWeight: n(method.financialWeight), ...(criteriaRows.length > 0 ? { criteria: criteriaRowsBody(criteriaRows) } : {}) }).then(done);
  };
  const evaluations = evals.state.kind === "ready" ? listOf<EvaluationDto>(evals.state.data, "evaluations") : [];
  const bidRows = bids.state.kind === "ready" ? listOf<BidDto>(bids.state.data, "bids") : [];
  return (
    <Page title="Bid evaluation" intro="Score each assigned bid on technical and financial criteria. Results are inputs to a human decision; AI analysis is advisory only.">
      <Back tenderId={tenderId} />
      {isMember && <p><Link href={`/committee/${encodeURIComponent(tenderId)}`}>Open the committee evaluation workspace</Link> (criterion scoring, drafts, collective evaluation)</p>}
      <p><Link href={`/tenders/${encodeURIComponent(tenderId)}/analysis`}>Open AI-assisted analysis</Link> · <Link href={`/tenders/${encodeURIComponent(tenderId)}/committee`}>Committee</Link></p>
      {bids.state.kind === "signedOut" && <SignedOut next={`/tenders/${tenderId}/evaluation`} />}
      {(bids.state.kind === "forbidden" || bids.state.kind === "error") && <Alert kind="error">Bids are not available to you for this tender{bids.state.kind === "error" ? `: ${bids.state.message}` : "."}</Alert>}
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {bids.state.kind === "loading" && <Loading>Loading…</Loading>}
      {bids.state.kind === "ready" && (bidRows.length === 0 ? <Empty>No bids are available for evaluation.</Empty> : (
        <Table caption="Bids" head={["Bid", "Amount", "Compliance", "Your evaluation", ""]}>
          {bidRows.map((b) => {
            const ev = evaluations.find((x) => x.bidId === b.bidId && x.evaluatorId === me?.userId);
            return (
              <tr key={b.bidId}>
                <td style={td}><Link href={`/bids/${encodeURIComponent(b.bidId)}`}>{b.bidId.slice(0, 8)}</Link></td><td style={td}>{money(b.financialProposal)}</td><td style={td}>{b.complianceStatus}</td>
                <td style={td}>{ev ? <><StatusBadge status={ev.evaluationStatus} /> {ev.totalScore ?? ""}</> : "Not started"}</td>
                <td style={td}>{isMember && !ev && <Btn disabled={busy} onClick={() => { setBusy(true); void api("POST", "/api/evaluations", { bidId: b.bidId }).then(done); }}>Start evaluation</Btn>}{isMember && ev && isOpenEvaluation(ev) && <><Btn disabled={busy} onClick={() => { setEditing(ev); setF(formFromEvaluation(ev)); setErrors({}); }}>Score</Btn> <Btn kind="primary" disabled={busy} onClick={() => setCompleting(ev.evaluationId)}>Complete</Btn></>}</td>
              </tr>
            );
          })}
        </Table>
      ))}
      {editing && (
        <form onSubmit={save} noValidate style={{ ...card, maxWidth: 520, marginTop: 16 }} aria-label="Scoring">
          <h2 style={{ marginTop: 0, fontSize: 18 }}>Score bid {editing.bidId.slice(0, 8)}</h2>
          <Field label="Technical score (0–100)" id="ts" error={errors.technicalScore}><input id="ts" inputMode="decimal" value={f.technicalScore} onChange={(e) => setF({ ...f, technicalScore: e.target.value })} style={inputStyle} /></Field>
          {!weighted && <Alert kind="info">This tender uses the lowest-evaluated-price method: bids are ranked by price, so there is no financial score. Score the technical side and compliance only.</Alert>}
          {hasCriteria && <Alert kind="info">This tender has evaluation criteria, so the technical score is calculated from the criterion scores. Score the criteria from Assigned tenders &rarr; Scoring instead of entering a technical score here.</Alert>}
          {weighted && <Field label="Financial score (0–100)" id="fs" error={errors.financialScore}><input id="fs" inputMode="decimal" value={f.financialScore} onChange={(e) => setF({ ...f, financialScore: e.target.value })} style={inputStyle} /></Field>}
          <Field label="Compliance" id="cr" error={errors.complianceResult}><select id="cr" value={f.complianceResult} onChange={(e) => setF({ ...f, complianceResult: e.target.value })} style={inputStyle}><option value="">Choose…</option><option>Compliant</option><option>NonCompliant</option></select></Field>
          <Field label="Comments" id="cm"><textarea id="cm" rows={3} value={f.comments} onChange={(e) => setF({ ...f, comments: e.target.value })} style={inputStyle} /></Field>
          <div style={{ display: "flex", gap: 8 }}><Btn type="submit" kind="primary" disabled={busy}>Save scores</Btn><Btn onClick={() => setEditing(null)}>Cancel</Btn></div>
        </form>
      )}
      {completing && <ConfirmDialog title="Complete this evaluation?" body="Once completed, your scores are final and cannot be changed." confirmLabel="Complete" busy={busy} onCancel={() => setCompleting(null)} onConfirm={() => { setBusy(true); void api("POST", `/api/evaluations/${encodeURIComponent(completing)}/complete`, {}).then(done); }} />}
      <h2>Results</h2>
      {results.state.kind === "ready" && (() => {
        const d = results.state.data;
        const ranking = isObj(d) && Array.isArray(d.ranking) ? (d.ranking as Array<Record<string, unknown>>) : [];
        return ranking.length === 0 ? <Empty>No ranking yet. Results appear once bids have completed evaluations.</Empty> : (
          <>
            <Table caption="Ranking (computed from completed evaluations; a tie is not a decision)" head={["Rank", "Bid", "Technical", "Financial", "Total", "Qualified", "Fully evaluated"]}>
              {ranking.map((r, i) => <tr key={i}><td style={td}>{String(r.rank ?? "–")}{r.tied === true ? " (tied)" : ""}</td><td style={td}>{String(r.bidId ?? "").slice(0, 8)}</td><td style={td}>{String(r.meanTechnicalScore ?? "")}</td><td style={td}>{String(r.meanFinancialScore ?? "")}</td><td style={td}>{String(r.meanTotalScore ?? "")}</td><td style={td}>{r.qualified === null ? "" : r.qualified ? "Yes" : "No"}</td><td style={td}>{r.fullyEvaluated === true ? "Yes" : "No"}</td></tr>)}
            </Table>
            {isMember && (
              <form onSubmit={submitReport} noValidate style={{ ...card, maxWidth: 560, marginTop: 16 }} aria-label="Evaluation report">
                <h2 style={{ marginTop: 0, fontSize: 18 }}>Evaluation report</h2>
                <p><small>The report records the committee&apos;s recommendation for the human award decision. It does not award anything.</small></p>
                <Field label="Recommended bid" id="rb"><select id="rb" value={reportBid} onChange={(e) => setReportBid(e.target.value)} style={inputStyle}><option value="">No recommendation</option>{ranking.filter((r) => r.rank === 1).map((r) => <option key={String(r.bidId)} value={String(r.bidId)}>Top-ranked bid {String(r.bidId).slice(0, 8)}</option>)}</select></Field>
                <Field label="Summary" id="rs" error={reportError}><textarea id="rs" rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} style={inputStyle} /></Field>
                <Btn type="submit" kind="primary" disabled={busy}>Submit report</Btn>
              </form>
            )}
          </>
        );
      })()}
      {(results.state.kind === "forbidden" || results.state.kind === "error") && <p>Results are not available yet.</p>}
      {(me?.roleName === "Procurement Broker" || me?.roleName === "Administrator") && (
        <form onSubmit={saveMethod} noValidate style={{ ...card, maxWidth: 560, marginTop: 16 }} aria-label="Evaluation methodology">
          <h2 style={{ marginTop: 0, fontSize: 18 }}>Evaluation methodology</h2>
          <Field label="Procurement type" id="pt"><select id="pt" value={method.procurementType} onChange={(e) => setMethod({ ...method, procurementType: e.target.value })} style={inputStyle}>{["Goods", "Works", "Consultancy"].map((t) => <option key={t}>{t}</option>)}</select></Field>
          <Field label="Minimum technical score (optional)" id="mt"><input id="mt" inputMode="decimal" value={method.minimumTechnicalScore} onChange={(e) => setMethod({ ...method, minimumTechnicalScore: e.target.value })} style={inputStyle} /></Field>
          <Field label="Technical weight (weighted methods)" id="tw"><input id="tw" inputMode="decimal" value={method.technicalWeight} onChange={(e) => setMethod({ ...method, technicalWeight: e.target.value })} style={inputStyle} /></Field>
          <Field label="Financial weight (weighted methods)" id="fw"><input id="fw" inputMode="decimal" value={method.financialWeight} onChange={(e) => setMethod({ ...method, financialWeight: e.target.value })} style={inputStyle} /></Field>
          <fieldset style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12, marginBottom: 12 }}>
            <legend>Scoring criteria (optional)</legend>
            <p><small>Define weighted criteria and evaluators score each one; the technical score is then calculated. Weights must total 100. Leave empty to keep a single technical score. Criteria cannot change once bids exist.</small></p>
            {criteriaRows.map((r, i) => {
              const set = (patch: Partial<CriterionRow>) => setCriteriaRows(criteriaRows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={i} style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", marginBottom: 8 }}>
                  <Field label={`Criterion ${i + 1} name`} id={`crn-${i}`}><input id={`crn-${i}`} value={r.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} style={inputStyle} /></Field>
                  <Field label="Weight (%)" id={`crw-${i}`}><input id={`crw-${i}`} inputMode="decimal" value={r.weight} onChange={(e) => set({ weight: e.target.value })} style={inputStyle} /></Field>
                  <Field label="Max score" id={`crm-${i}`}><input id={`crm-${i}`} inputMode="decimal" value={r.maxScore} onChange={(e) => set({ maxScore: e.target.value })} style={inputStyle} /></Field>
                  <Field label="Guidance for evaluators" id={`crg-${i}`}><input id={`crg-${i}`} value={r.guidance} maxLength={1000} onChange={(e) => set({ guidance: e.target.value })} style={inputStyle} /></Field>
                  <Btn onClick={() => setCriteriaRows(criteriaRows.filter((_, j) => j !== i))}>Remove criterion {i + 1}</Btn>
                </div>
              );
            })}
            <Btn onClick={() => setCriteriaRows([...criteriaRows, emptyCriterionRow()])} disabled={criteriaRows.length >= 20}>Add criterion</Btn>
            {criteriaError && <Alert kind="error">{criteriaError}</Alert>}
          </fieldset>
          <Btn type="submit" disabled={busy}>Save methodology</Btn>
        </form>
      )}
    </Page>
  );
}
