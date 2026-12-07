/** Pure helpers for the committee / evaluation / AI screens. */
export interface AssignmentDto { assignmentId: string; tenderId: string; evaluatorId: string; status: string; assignedAt: string; evaluationDeadline?: string | null; declaration: { hasConflict: boolean; details?: string } | null }
export interface EvaluationDto { evaluationId: string; bidId: string; tenderId: string; evaluatorId: string; technicalScore: number | null; financialScore: number | null; totalScore: number | null; comments: string; complianceResult: string | null; evaluationStatus: string; finalResult: string | null; round: number; criterionScores?: Array<{ criterionId: string; score: number; comment: string; evidenceReference: string }> }
export interface SourceRefDto { ref: string; quote: string | null }
/** Mirrors AIAnalysis.toJSON(): system-computed facts and model observations are separate lists, and every item cites its sources. */
export interface Finding { kind: string; category: string; statement: string; severity: string; sources: SourceRefDto[] }
export interface FollowUpDto { followUpId: string; question: string; askedAt: string; answer: string; observations: Finding[]; modelName: string; discardedFindings: number }
export interface AnalysisDto {
  analysisId: string; analysisType: string; bidId: string | null; status: string; failureCode: string | null; summary: string | null;
  extractedFacts: Finding[]; aiObservations: Finding[]; recommendation: string | null; riskLevel: string | null; confidenceScore: number | null;
  modelName: string | null; discardedFindings: number; analysisDate: string; followUps: FollowUpDto[];
}
export const MAX_FOLLOW_UPS = 10;
export const QUESTION_MIN = 3;
export const QUESTION_MAX = 500;
/** Why a question cannot be sent, or null. */
export const questionProblem = (q: string): string | null => {
  const n = q.trim().length;
  return n < QUESTION_MIN ? `Type a question of at least ${QUESTION_MIN} characters.` : n > QUESTION_MAX ? `Keep the question under ${QUESTION_MAX} characters (now ${n}).` : null;
};
/** "BID-1.technicalProposal" -> shown as written; a quote, when present, is appended. */
export const sourceLabel = (s: SourceRefDto) => (s.quote ? `${s.ref}: “${s.quote}”` : s.ref);
export const ANALYSIS_TYPES = ["Document Analysis", "Bid Comparison", "Compliance Check", "Risk Assessment"] as const;
export const AI_NOTICE = "AI-generated decision support. It is a recommendation for authorized human reviewers, not a verified result and not a decision. Review the sources before relying on it.";

export interface ScoreForm { technicalScore: string; financialScore: string; complianceResult: string; comments: string }
export type ScoreProblems = Partial<Record<keyof ScoreForm, string>>;
const isScore = (v: string) => v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100;
export function scoreProblems(f: ScoreForm, weighted = true): ScoreProblems {
  const p: ScoreProblems = {};
  if (!isScore(f.technicalScore)) p.technicalScore = "Enter a score from 0 to 100.";
  if (weighted && !isScore(f.financialScore)) p.financialScore = "Enter a score from 0 to 100.";
  if (f.complianceResult !== "Compliant" && f.complianceResult !== "NonCompliant") p.complianceResult = "Choose a compliance result.";
  return p;
}
/** The financial score only applies to the weighted technical/financial method; lowest-evaluated-price tenders must not send it. */
export const scoreBody = (f: ScoreForm, weighted = true) => ({ technicalScore: Number(f.technicalScore), ...(weighted ? { financialScore: Number(f.financialScore) } : {}), complianceResult: f.complianceResult, ...(f.comments.trim() ? { comments: f.comments.trim() } : {}) });
export const formFromEvaluation = (e: EvaluationDto): ScoreForm => ({ technicalScore: e.technicalScore === null ? "" : String(e.technicalScore), financialScore: e.financialScore === null ? "" : String(e.financialScore), complianceResult: e.complianceResult ?? "", comments: e.comments });
export const isOpenEvaluation = (e: EvaluationDto) => e.evaluationStatus !== "Completed";
export const severityRank: Record<string, number> = { High: 0, Medium: 1, Low: 2, Info: 3 };
export const sortFindings = (f: Finding[]): Finding[] => [...f].sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9));
