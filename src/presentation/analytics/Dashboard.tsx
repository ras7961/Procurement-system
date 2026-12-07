"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DashboardView } from "./DashboardView";
import { loadDashboard } from "./analyticsClient";
import { browserTimeZone, DEFAULT_PRESET, periodProblem, presetPeriod, type DashboardData, type PeriodChoice, type PresetId, type Screen } from "./analyticsView";

/** Container for the dashboard: holds the period, asks the server (which decides the scope), shows loading / error / empty states. */
export function Dashboard() {
  const timeZone = useMemo(() => browserTimeZone(), []);
  const [draft, setDraft] = useState<PeriodChoice>(() => presetPeriod(DEFAULT_PRESET));
  const [applied, setApplied] = useState<PeriodChoice>(draft);
  const [screen, setScreen] = useState<Screen<DashboardData>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void loadDashboard(applied, timeZone).then((next) => { if (active) setScreen(next); });
    return () => { active = false; };
  }, [applied, timeZone, attempt]);

  const apply = useCallback((value: PeriodChoice) => { setScreen({ kind: "loading" }); setApplied(value); setAttempt((n) => n + 1); }, []);
  const problem = periodProblem(draft);
  return (
    <DashboardView
      screen={screen}
      onRetry={() => apply(applied)}
      filter={{ value: draft, timeZone, problem, busy: screen.kind === "loading", onChange: setDraft, onApply: () => { if (problem === null) apply(draft); }, onPreset: (id: PresetId) => { const p = presetPeriod(id); setDraft(p); apply(p); } }}
    />
  );
}
