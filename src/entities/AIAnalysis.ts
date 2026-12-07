import { AIResponseValidationException, InvalidAnalysisInputException } from "./exceptions";

/**
 * ODD: entities.AIAnalysis (SDD "AI Analysis" entity). The stored result of an AI-assisted analysis.
 *
 * DECISION SUPPORT ONLY. An analysis has no score, rank, approval or award field, and nothing in the system reads it to decide anything.
 * Every serialized analysis carries `aiGenerated: true` and a notice that it is not a verified procurement decision.
 *
 * Explainability: every finding is either
 *   - "ExtractedFact": computed by the system itself from structured tender/bid data (never by the model), or
 *   - "AIObservation": written by the model, and kept only if it cites at least one real source reference
 *     (and any quotation it gives really occurs in that source). Unsupported model output is discarded and counted.
 * Source references look like BID-1.technicalProposal or TENDER.requirements[2]; `inputReferences` maps BID-n back to the bid id.
 *
 * ODD attributes mapped: analysisId, analysisType, relatedEntityId (tenderId / bidId), inputData (inputReferences),
 * analysisResult (summary + findings), recommendation, riskLevel, confidenceScore, modelName, analysisDate, status.
 * `reviewedBy`/reviewAnalysis() are deferred (see the Stage 4 report): reviewing must not be confused with approving.
 */
export const ANALYSIS_TYPES = ["Document Analysis", "Bid Comparison", "Compliance Check", "Risk Assessment"] as const;
export type AnalysisType = (typeof ANALYSIS_TYPES)[number];
export const ANALYSIS_STATUSES = ["Processing", "Completed", "Failed"] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];
export const RISK_LEVELS = ["Low", "Medium", "High"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const FINDING_SEVERITIES = ["Info", "Low", "Medium", "High"] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];
export type FindingKind = "ExtractedFact" | "AIObservation";

export const AI_NOTICE = "AI-generated decision support for human reviewers. It is not a verified procurement decision and does not evaluate, score, approve or award anything.";
export const DEFAULT_ANALYSIS_PAGE_SIZE = 20;
export const MAX_ANALYSIS_PAGE_SIZE = 100;
export const MAX_FINDINGS = 60;
export const MAX_SUMMARY_LENGTH = 3000;
export const MAX_STATEMENT_LENGTH = 1000;
export const MAX_RECOMMENDATION_LENGTH = 2000;
/** Stage 12: follow-up questions about a Completed analysis. */
export const MAX_FOLLOW_UPS = 10;
export const MIN_QUESTION_LENGTH = 3;
export const MAX_QUESTION_LENGTH = 500;
export const MAX_ANSWER_LENGTH = 3000;

export interface SourceReference {
  /** e.g. "BID-2.technicalProposal" or "TENDER.requirements[0]". */
  ref: string;
  /** An exact excerpt of the source that supports the finding, or null. */
  quote: string | null;
}
export interface Finding {
  kind: FindingKind;
  category: string;
  statement: string;
  severity: FindingSeverity;
  sources: SourceReference[];
}
export interface InputReference {
  label: string;
  bidId: string;
}

/**
 * Stage 12: a reviewer's question about a Completed analysis and the model's answer. Like the analysis it is decision support only:
 * the answer is plain text plus observations that cite real sources (validated exactly like analysis observations). Only a
 * successful answer is stored; a failed attempt is not, and does not use up one of the MAX_FOLLOW_UPS.
 */
export interface FollowUp {
  followUpId: string;
  question: string;
  askedBy: string;
  askedAt: Date;
  answer: string;
  observations: Finding[];
  modelName: string;
  discardedFindings: number;
}

export interface AIAnalysisProps {
  analysisId: string;
  analysisType: AnalysisType;
  tenderId: string;
  /** The single bid analysed, or null for a comparison of all eligible bids. */
  bidId: string | null;
  requestedBy: string;
  inputReferences: InputReference[];
  summary: string | null;
  findings: Finding[];
  recommendation: string | null;
  riskLevel: RiskLevel | null;
  confidenceScore: number | null;
  modelName: string | null;
  discardedFindings: number;
  analysisDate: Date;
  status: AnalysisStatus;
  /** A fixed, safe reason code when status is Failed (never provider text). */
  failureCode: string | null;
  /** Stage 12. Oldest first. Analyses stored before Stage 12 have none. */
  followUps: FollowUp[];
}

export interface CompleteAnalysisInput {
  summary: string;
  findings: Finding[];
  recommendation: string | null;
  riskLevel: RiskLevel | null;
  confidenceScore: number | null;
  modelName: string;
  discardedFindings: number;
}

export class AIAnalysis {
  #p: AIAnalysisProps;

  private constructor(props: AIAnalysisProps) {
    this.#p = { ...props, inputReferences: props.inputReferences.map((r) => ({ ...r })), findings: props.findings.map(copyFinding), followUps: (props.followUps ?? []).map(copyFollowUp) };
  }

  /** ODD createAnalysis(): starts in Processing. */
  static start(input: { analysisId: string; analysisType: AnalysisType; tenderId: string; bidId: string | null; requestedBy: string; inputReferences: InputReference[]; now: Date }): AIAnalysis {
    if (!(ANALYSIS_TYPES as readonly string[]).includes(input.analysisType)) throw new InvalidAnalysisInputException(`analysisType must be one of: ${ANALYSIS_TYPES.join(", ")}`);
    if (input.inputReferences.length === 0) throw new InvalidAnalysisInputException("there is no eligible bid to analyse");
    return new AIAnalysis({
      analysisId: input.analysisId,
      analysisType: input.analysisType,
      tenderId: input.tenderId,
      bidId: input.bidId,
      requestedBy: input.requestedBy,
      inputReferences: input.inputReferences,
      summary: null,
      findings: [],
      recommendation: null,
      riskLevel: null,
      confidenceScore: null,
      modelName: null,
      discardedFindings: 0,
      analysisDate: input.now,
      status: "Processing",
      failureCode: null,
      followUps: [],
    });
  }

  static restore(props: AIAnalysisProps): AIAnalysis {
    return new AIAnalysis(props);
  }

  /** ODD saveAnalysisResult(): only a Processing analysis can be completed, and the content is re-checked. */
  complete(input: CompleteAnalysisInput): void {
    this.#requireProcessing();
    const problems: string[] = [];
    if (input.summary.trim() === "" || input.summary.length > MAX_SUMMARY_LENGTH) problems.push("summary");
    if (input.findings.length > MAX_FINDINGS) problems.push("too many findings");
    if (input.findings.some((f) => f.sources.length === 0 || f.statement.trim() === "")) problems.push("a finding has no source or no statement");
    if (input.recommendation !== null && input.recommendation.length > MAX_RECOMMENDATION_LENGTH) problems.push("recommendation");
    if (input.riskLevel !== null && !(RISK_LEVELS as readonly string[]).includes(input.riskLevel)) problems.push("riskLevel");
    if (input.confidenceScore !== null && !(input.confidenceScore >= 0 && input.confidenceScore <= 1)) problems.push("confidenceScore");
    if (problems.length > 0) throw new AIResponseValidationException({ details: { problems } });
    this.#p = { ...this.#p, ...input, findings: input.findings.map(copyFinding), status: "Completed", failureCode: null };
  }

  /** ODD updateAnalysisStatus(Failed). */
  fail(failureCode: string, modelName: string | null): void {
    this.#requireProcessing();
    this.#p = { ...this.#p, status: "Failed", failureCode, modelName };
  }

  get analysisId(): string { return this.#p.analysisId; }
  get tenderId(): string { return this.#p.tenderId; }
  get bidId(): string | null { return this.#p.bidId; }
  get analysisType(): AnalysisType { return this.#p.analysisType; }
  get status(): AnalysisStatus { return this.#p.status; }
  get requestedBy(): string { return this.#p.requestedBy; }
  get analysisDate(): Date { return new Date(this.#p.analysisDate); }
  get followUpCount(): number { return this.#p.followUps.length; }
  get inputReferences(): InputReference[] { return this.#p.inputReferences.map((r) => ({ ...r })); }
  get summary(): string | null { return this.#p.summary; }

  /** The persistence/API form. Dates are ISO strings in the API form of other entities; here they stay Dates for the mapper (see toApiJSON). */
  toProps(): AIAnalysisProps {
    return { ...this.#p, inputReferences: this.#p.inputReferences.map((r) => ({ ...r })), findings: this.#p.findings.map(copyFinding), followUps: this.#p.followUps.map(copyFollowUp), analysisDate: new Date(this.#p.analysisDate) };
  }

  /** The response form: always labelled as AI-generated, and the facts are listed apart from the AI's observations. */
  toJSON() {
    const p = this.toProps();
    return {
      aiGenerated: true as const,
      notice: AI_NOTICE,
      analysisId: p.analysisId,
      analysisType: p.analysisType,
      tenderId: p.tenderId,
      bidId: p.bidId,
      requestedBy: p.requestedBy,
      inputReferences: p.inputReferences,
      status: p.status,
      failureCode: p.failureCode,
      summary: p.summary,
      extractedFacts: p.findings.filter((f) => f.kind === "ExtractedFact"),
      aiObservations: p.findings.filter((f) => f.kind === "AIObservation"),
      recommendation: p.recommendation,
      riskLevel: p.riskLevel,
      confidenceScore: p.confidenceScore,
      modelName: p.modelName,
      discardedFindings: p.discardedFindings,
      analysisDate: p.analysisDate.toISOString(),
      followUps: p.followUps.map((f) => ({ ...f, askedAt: f.askedAt.toISOString() })),
    };
  }

  #requireProcessing(): void {
    if (this.#p.status !== "Processing") throw new InvalidAnalysisInputException("the analysis is already finished");
  }
}

function copyFinding(f: Finding): Finding {
  return { ...f, sources: f.sources.map((s) => ({ ...s })) };
}

function copyFollowUp(f: FollowUp): FollowUp {
  return { ...f, askedAt: new Date(f.askedAt), observations: f.observations.map(copyFinding) };
}

/** Validates and builds a follow-up (the answer must already have passed validateAIOutput). */
export function newFollowUp(input: Omit<FollowUp, "question" | "answer"> & { question: string; answer: string }): FollowUp {
  const problems: string[] = [];
  const question = input.question.trim();
  if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) problems.push("question");
  const answer = input.answer.trim();
  if (answer === "" || answer.length > MAX_ANSWER_LENGTH) problems.push("answer");
  if (input.observations.some((f) => f.sources.length === 0 || f.statement.trim() === "")) problems.push("an observation has no source or no statement");
  if (problems.length > 0) throw new AIResponseValidationException({ details: { problems } });
  return copyFollowUp({ ...input, question, answer });
}
