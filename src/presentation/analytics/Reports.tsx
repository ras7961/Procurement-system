"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ReportsView } from "./ReportsView";
import { loadReport, loadReportList } from "./analyticsClient";
import { browserTimeZone, DEFAULT_PRESET, exportHref, periodProblem, presetPeriod, type PeriodChoice, type PresetId, type ReportData, type ReportListItem, type Screen } from "./analyticsView";

/** Container for the reports screen. The report list, the rows and the CSV all come from the server, which applies the caller's scope. */
export function Reports() {
  const timeZone = useMemo(() => browserTimeZone(), []);
  const [list, setList] = useState<Screen<ReportListItem[]>>({ kind: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<PeriodChoice>(() => presetPeriod(DEFAULT_PRESET));
  const [applied, setApplied] = useState<PeriodChoice>(draft);
  const [report, setReport] = useState<Screen<ReportData> | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void loadReportList().then((next) => { if (active) setList(next); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    if (selected === null) return;
    let active = true;
    void loadReport(selected, applied, timeZone).then((next) => { if (active) setReport(next); });
    return () => { active = false; };
  }, [selected, applied, timeZone]);

  const problem = periodProblem(draft);
  const apply = useCallback((p: PeriodChoice) => { setReport((r) => (r === null ? r : { kind: "loading" })); setApplied(p); }, []);
  const select = useCallback((id: string) => { setReport({ kind: "loading" }); setSelected(id); }, []);
  return (
    <ReportsView
      list={list} selected={selected} report={report} onSelect={select} onRetry={() => setAttempt((n) => n + 1)}
      exportUrl={selected === null || report?.kind !== "ready" ? null : exportHref(selected, applied, timeZone)}
      filter={{ value: draft, timeZone, problem, busy: report?.kind === "loading", onChange: setDraft, onApply: () => { if (problem === null) apply(draft); }, onPreset: (id: PresetId) => { const p = presetPeriod(id); setDraft(p); apply(p); } }}
    />
  );
}
