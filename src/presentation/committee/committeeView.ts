/** Stage 10.3A. Pure helpers for the committee workspace (no React, no fetch), so they can be unit-tested. */
export interface CriterionDto { criterionId: string; name: string; description: string; guidance: string; maxScore: number; weight: number }
export interface CriterionScoreDto { criterionId: string; score: number; comment: string; evidenceReference: string }
export interface MyAssignmentDto {
  assignmentId: string; tenderId: string; evaluatorId: string; status: string; assignedAt: string; evaluationDeadline: string | null;
  declaration: { hasConflict: boolean; details?: string } | null;
  tender: { tenderId: string; title: string; status: string; submissionDeadline: string };
}
export interface ProgressMemberDto { evaluatorId: string; declaration: string; counted: boolean; evaluationDeadline: string | null; totalBids: number; completed: number; inProgress: number }
export interface ProgressDto { eligibleBids: number; members: ProgressMemberDto[]; collectiveReady: boolean; reportSubmitted: boolean; requiredMembers: number }

export const ASSIGNMENT_FILTERS = ["All", "Declaration needed", "Evaluating", "Overdue", "Waiting for the others"] as const;
export type AssignmentFilter = (typeof ASSIGNMENT_FILTERS)[number];

export type MyProgress = { completed: number; total: number } | null;

/** Where an assignment stands for the member. Overdue = a deadline in the past while the member is not finished. */
export function assignmentState(a: MyAssignmentDto, progress: MyProgress, now: Date): AssignmentFilter {
  if (a.declaration === null) return "Declaration needed";
  const finished = progress !== null && progress.total > 0 && progress.completed >= progress.total;
  if (!finished && a.evaluationDeadline !== null && new Date(a.evaluationDeadline).getTime() < now.getTime()) return "Overdue";
  if (finished) return "Waiting for the others";
  return "Evaluating";
}

export function filterAssignments(rows: MyAssignmentDto[], progress: Record<string, MyProgress>, filter: AssignmentFilter, now: Date): MyAssignmentDto[] {
  if (filter === "All") return rows;
  return rows.filter((a) => assignmentState(a, progress[a.tenderId] ?? null, now) === filter);
}

export function deadlineText(iso: string | null, now: Date): string {
  if (iso === null) return "No deadline set";
  const days = Math.ceil((new Date(iso).getTime() - now.getTime()) / 86_400_000);
  const date = iso.slice(0, 10);
  if (days < 0) return `${date} (overdue)`;
  return days === 0 ? `${date} (today)` : `${date} (${days} day${days === 1 ? "" : "s"} left)`;
}

// ───── criterion scoring form ─────
export interface CriterionForm { score: string; comment: string; evidenceReference: string }
export type CriteriaForm = Record<string, CriterionForm>;

export function formFromScores(criteria: CriterionDto[], scores: CriterionScoreDto[]): CriteriaForm {
  const out: CriteriaForm = {};
  for (const c of criteria) {
    const s = scores.find((x) => x.criterionId === c.criterionId);
    out[c.criterionId] = { score: s ? String(s.score) : "", comment: s?.comment ?? "", evidenceReference: s?.evidenceReference ?? "" };
  }
  return out;
}

export function criterionProblems(criteria: CriterionDto[], form: CriteriaForm, requireAll: boolean): Record<string, string> {
  const p: Record<string, string> = {};
  for (const c of criteria) {
    const f = form[c.criterionId] ?? { score: "", comment: "", evidenceReference: "" };
    const entered = f.score.trim() !== "";
    if (!entered) { if (requireAll) p[c.criterionId] = "Enter a score."; continue; }
    const n = Number(f.score);
    if (!Number.isFinite(n) || n < 0 || n > c.maxScore) p[c.criterionId] = `Enter a score from 0 to ${c.maxScore}.`;
    if (f.comment.length > 1000) p[c.criterionId] = "The comment is too long (1000 characters at most).";
    if (f.evidenceReference.length > 300) p[c.criterionId] = "The evidence reference is too long (300 characters at most).";
  }
  return p;
}

/** The criteria the member has filled in, as the API expects them (a draft may be partial). */
export const criterionScoresBody = (criteria: CriterionDto[], form: CriteriaForm) =>
  criteria.flatMap((c) => {
    const f = form[c.criterionId];
    if (!f || f.score.trim() === "") return [];
    return [{ criterionId: c.criterionId, score: Number(f.score), comment: f.comment.trim(), evidenceReference: f.evidenceReference.trim() }];
  });

/** Preview of the technical score the server will calculate (same rule); null until every criterion has a valid score. */
export function previewTechnicalScore(criteria: CriterionDto[], form: CriteriaForm): number | null {
  if (criteria.length === 0) return null;
  let total = 0;
  for (const c of criteria) {
    const f = form[c.criterionId];
    if (!f || f.score.trim() === "") return null;
    const n = Number(f.score);
    if (!Number.isFinite(n) || n < 0 || n > c.maxScore) return null;
    total += (c.weight * n) / c.maxScore;
  }
  return Math.round(total * 1e6) / 1e6;
}

// ───── broker criteria editor ─────
export interface CriterionRow { name: string; maxScore: string; weight: string; guidance: string }
export const emptyCriterionRow = (): CriterionRow => ({ name: "", maxScore: "10", weight: "", guidance: "" });

export function criteriaRowsProblem(rows: CriterionRow[]): string | null {
  if (rows.length === 0) return null; // no criteria: the original single-score model
  if (rows.length > 20) return "At most 20 criteria.";
  const names = new Set<string>();
  let total = 0;
  for (const r of rows) {
    const name = r.name.trim();
    if (name === "") return "Every criterion needs a name.";
    if (names.has(name.toLowerCase())) return `The criterion name "${name}" is used twice.`;
    names.add(name.toLowerCase());
    const max = Number(r.maxScore);
    const w = Number(r.weight);
    if (!Number.isFinite(max) || max <= 0 || max > 100) return `"${name}": the maximum score must be above 0 and at most 100.`;
    if (!Number.isFinite(w) || w <= 0 || r.weight.trim() === "") return `"${name}": enter a weight above 0.`;
    total += w;
  }
  return Math.abs(total - 100) > 1e-6 ? `The weights total ${Math.round(total * 1e6) / 1e6}; they must total 100.` : null;
}

export const criteriaRowsBody = (rows: CriterionRow[]) => rows.map((r) => ({ name: r.name.trim(), maxScore: Number(r.maxScore), weight: Number(r.weight), ...(r.guidance.trim() ? { guidance: r.guidance.trim() } : {}) }));
