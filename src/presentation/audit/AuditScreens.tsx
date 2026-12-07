"use client";
import Link from "next/link";
import { useState } from "react";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { Alert, Btn, Empty, Field, Loading, Page, Pager, Table, inputStyle, td, when } from "@/presentation/shell/ui";
import { actorLabel, AUDIT_OUTCOMES, detailsLabel, EMPTY_FILTERS, ENTITY_TYPES, filterProblem, outcomeBadge, toParams, type AuditEventDto, type AuditFilters } from "./auditView";

const PAGE = 25;

/** Audit log (Administrator, Stage 13): who did what to which record, when, and the outcome. Read-only; records identifiers, never content. */
export function AuditLogPage() {
  const [draft, setDraft] = useState<AuditFilters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<AuditFilters>(EMPTY_FILTERS);
  const [skip, setSkip] = useState(0);
  const problem = filterProblem(draft);
  const { state } = useResource(() => api<unknown>("GET", `/api/audit-events${qs({ ...toParams(applied), limit: PAGE, skip })}`), [applied, skip]);
  const set = (key: keyof AuditFilters) => (v: string) => setDraft({ ...draft, [key]: v });
  const apply = () => { if (problem) return; setSkip(0); setApplied(draft); };
  return (
    <Page title="Audit log" intro="A permanent record of important actions: sign-ins, status changes, decisions and document actions. It stores who, what, which record, when and the outcome, never the content. It cannot be edited.">
      <form onSubmit={(e) => { e.preventDefault(); apply(); }} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }} aria-label="Audit filters">
        <Field label="Action" id="aaction" hint="for example tender.publish"><input id="aaction" value={draft.action} onChange={(e) => set("action")(e.target.value)} style={inputStyle} /></Field>
        <Field label="Record type" id="atype"><select id="atype" value={draft.entityType} onChange={(e) => set("entityType")(e.target.value)} style={inputStyle}><option value="">All</option>{ENTITY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
        <Field label="Record id" id="aid"><input id="aid" value={draft.entityId} onChange={(e) => set("entityId")(e.target.value)} style={inputStyle} /></Field>
        <Field label="Outcome" id="aout"><select id="aout" value={draft.outcome} onChange={(e) => set("outcome")(e.target.value)} style={inputStyle}><option value="">All</option>{AUDIT_OUTCOMES.map((o) => <option key={o} value={o}>{o}</option>)}</select></Field>
        <Field label="From" id="afrom"><input id="afrom" type="date" value={draft.from} onChange={(e) => set("from")(e.target.value)} style={inputStyle} /></Field>
        <Field label="To" id="ato"><input id="ato" type="date" value={draft.to} onChange={(e) => set("to")(e.target.value)} style={inputStyle} /></Field>
        <Btn type="submit" kind="primary" disabled={problem !== null}>Apply filters</Btn>
        <Btn onClick={() => { setDraft(EMPTY_FILTERS); setApplied(EMPTY_FILTERS); setSkip(0); }}>Clear</Btn>
      </form>
      {problem && <Alert kind="error">{problem}</Alert>}
      {state.kind === "loading" && <Loading>Loading…</Loading>}
      {state.kind === "signedOut" && <Alert kind="error">Please <Link href="/login?next=/audit">sign in</Link> to continue.</Alert>}
      {state.kind === "forbidden" && <Alert kind="error">The audit log is available to Administrators only.</Alert>}
      {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
      {state.kind === "ready" && (() => {
        const rows = listOf<AuditEventDto>(state.data, "events");
        const total = (state.data as { total?: number } | null)?.total;
        return (
          <>
            {typeof total === "number" && <p aria-live="polite">{total} {total === 1 ? "event" : "events"} found.</p>}
            {rows.length === 0 ? <Empty>No audit events match.</Empty> : (
              <Table caption="Audit events" head={["When", "Who", "Action", "Record", "Outcome", "Details"]}>
                {rows.map((e) => (
                  <tr key={e.eventId}>
                    <td style={td}>{when(e.occurredAt)}</td><td style={td}>{actorLabel(e)}</td><td style={td}><code>{e.action}</code></td>
                    <td style={td}>{e.entityType}{e.entityId ? ` ${e.entityId}` : ""}</td><td style={td}><span className={`badge ${outcomeBadge(e.outcome)}`}>{e.outcome}</span></td><td style={td}>{detailsLabel(e.details)}</td>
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
