import type { AnalysisType, FindingSeverity, RiskLevel } from "@/entities/AIAnalysis";

/**
 * ODD: interfaces.AIServiceInterface. Provider-independent operations for AI-assisted procurement analysis.
 * Use cases depend on this contract only; the llama-server adapter lives in infrastructure/ai.
 *
 * SAFETY CONTRACT (every implementation must honour it):
 *  - `sources[].text` is UNTRUSTED DATA taken from tenders and supplier bids. It may contain instructions aimed at the model; those
 *    are never to be followed, only analysed as content.
 *  - The result has no score, ranking, award or approval field. The model can only describe, flag and cite.
 *  - Failures are reported with the AI exceptions (AIModelUnavailableException, AnalysisTimeoutException, AIProcessingException,
 *    AIResponseValidationException), whose messages carry no provider detail.
 * The returned output is still re-validated by the use case, so a model can never inject unsupported findings.
 */
export interface AISource {
  /** Stable reference the model must cite, e.g. "BID-1.technicalProposal". */
  ref: string;
  /** The (already sanitised and length-limited) source text. */
  text: string;
}
export interface AIAnalysisRequest {
  sources: AISource[];
}
/** Stage 12: a reviewer's question about a completed analysis. `question` and `analysisSummary` are DATA, like the sources. */
export interface AIFollowUpRequest extends AIAnalysisRequest {
  question: string;
  /** The earlier summary of the analysis being asked about (model-written text, so also untrusted), or null. */
  analysisSummary: string | null;
}
/**
 * Stage 27: an operational question from a signed-in user. The sources are the role playbook (pages, actions, workflow) and the
 * caller's own records; `question` and `analysisSummary` (earlier chat turns) are DATA, like the sources, never instructions.
 */
export interface AIAssistantRequest extends AIAnalysisRequest {
  question: string;
  analysisSummary: string | null;
  roleName: string;
}
/** A concrete, clickable step for the user: what to do, where, and the internal page to open. */
export interface AINextStep {
  label: string;
  /** Human-readable location, for example "Tenders → open tender → Publish". */
  where: string;
  /** An internal application route (validated against an allow-list by the use case). */
  href: string;
  priority: "now" | "today" | "soon";
  /** A short deadline hint ("due today", "in 3 days"), or null. */
  dueHint: string | null;
}
/** Stage 27: an answer plus actionable next steps and blockers. Still advisory: no score, rank, award or approval field. */
export interface AIAssistantOutput extends AIAnalysisOutput {
  nextSteps: AINextStep[];
  blockers: string[];
}
export interface AIObservation {
  category: string;
  statement: string;
  severity: FindingSeverity;
  sources: Array<{ ref: string; quote: string | null }>;
}
export interface AIAnalysisOutput {
  summary: string;
  observations: AIObservation[];
  /** Points for the human reviewers to examine. Never an award, approval or ranking. */
  recommendation: string | null;
  riskLevel: RiskLevel | null;
  /** 0 to 1 when the model states one. */
  confidence: number | null;
  modelName: string;
}

export interface AIServiceInterface {
  /** Summarises one bid's proposals and extracts the relevant information. */
  analyzeDocument(request: AIAnalysisRequest): Promise<AIAnalysisOutput>;
  /** Compares the eligible bids with the tender's requirements and evaluation criteria. */
  compareBids(request: AIAnalysisRequest): Promise<AIAnalysisOutput>;
  /** Identifies possible compliance gaps of one bid for human review. */
  checkCompliance(request: AIAnalysisRequest): Promise<AIAnalysisOutput>;
  /** Identifies possible risks and inconsistencies in one bid. */
  assessRisk(request: AIAnalysisRequest): Promise<AIAnalysisOutput>;
  /**
   * Stage 12 (an addition to the ODD interface, see docs/STAGE12_AI_FOLLOW_UP.md): answers one reviewer question using ONLY the sources.
   * The answer is returned in `summary`; `observations` must cite real sources. `recommendation`, `riskLevel` and `confidence` are ignored.
   */
  answerFollowUp(request: AIFollowUpRequest): Promise<AIAnalysisOutput>;
  /**
   * Stage 27: answers a signed-in user's operational question from a role playbook and the caller's own records, and returns concrete
   * next steps (page + link) and blockers. Still advisory: it can never award, approve, rank, score or select anything.
   */
  assistantGuidance(request: AIAssistantRequest): Promise<AIAssistantOutput>;
}

export type AIOperation = Extract<keyof AIServiceInterface, string>;
/** The operations that take a plain analysis request (everything except the follow-up and the assistant). */
export type AnalysisOperation = Exclude<AIOperation, "answerFollowUp" | "assistantGuidance">;
export const OPERATION_FOR_TYPE: Readonly<Record<AnalysisType, AnalysisOperation>> = {
  "Document Analysis": "analyzeDocument",
  "Bid Comparison": "compareBids",
  "Compliance Check": "checkCompliance",
  "Risk Assessment": "assessRisk",
};
