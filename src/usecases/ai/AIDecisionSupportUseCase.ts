import { AIAnalysis, type AnalysisType, ANALYSIS_TYPES, MAX_ANSWER_LENGTH, MAX_FOLLOW_UPS, MAX_QUESTION_LENGTH, MIN_QUESTION_LENGTH, newFollowUp } from "@/entities/AIAnalysis";
import type { Bid } from "@/entities/Bid";
import {
  AIContextExceededException,
  AIModelUnavailableException,
  AIProcessingException,
  AIResponseValidationException,
  AIAnalysisNotFoundException,
  AnalysisTimeoutException,
  AppError,
  BidNotFoundException,
  InvalidAnalysisInputException,
  InvalidTenderStatusException,
  TenderNotFoundException,
  UnauthorizedAccessException,
} from "@/entities/exceptions";
import type { Tender } from "@/entities/Tender";
import type { AIAnalysisRepositoryInterface } from "@/interfaces/repositories/AIAnalysisRepositoryInterface";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import { OPERATION_FOR_TYPE, type AIServiceInterface } from "@/interfaces/services/AIServiceInterface";
import { generateId } from "@/shared/utilities/uuid";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { PdfTextExtractorInterface } from "@/interfaces/services/PdfTextExtractorInterface";
import { readBidDocumentTexts } from "./bidDocumentTexts";
import type { DocumentRepositoryInterface } from "@/interfaces/repositories/DocumentRepositoryInterface";
import type { DocumentStorageInterface } from "@/interfaces/services/DocumentStorageInterface";
import type { AISource } from "@/interfaces/services/AIServiceInterface";
import { buildSources, extractFacts, labelBids, MAX_COMPARED_BIDS, sanitizeSourceText, toInputReferences } from "./analysisSources";
import { validateAIOutput } from "./validateAIOutput";

/**
 * ODD: usecases.AIDecisionSupportUseCase (SRS/SDD "AI-Assisted Procurement Decision Support").
 *
 * DECISION SUPPORT ONLY. By construction this class has NO access to the evaluation, evaluation-report or tender-status write paths:
 * it is given only read access to tenders, bids and committee assignments, plus the AI analysis repository. It cannot score, complete,
 * recommend, approve or award anything, and nothing else in the system reads an analysis to decide anything.
 *
 * PERMISSIONS (no new permission or role): the same as reading evaluations, `evaluation:read`, with the same visibility rules as the
 * evaluation module: the Administrator; the Broker who owns the tender; an assigned, conflict-free committee member of THAT tender.
 * Suppliers are always refused, so one supplier's bid can never reach another supplier. Anyone else gets "not found".
 *
 * CONFIDENTIALITY: analyses (which contain bid content) are created and read only once the tender is Closed (read: Closed or Awarded),
 * the same sealing as evaluations. Only eligible bids are analysed (Bid.isEligibleForEvaluation()): a withdrawn bid is never sent to the
 * AI, never compared, and asking for it looks like "bid not found". The AI sees bids under neutral labels, never supplier identity.
 *
 * EXPLAINABILITY: facts are computed by the system (ExtractedFact); the model's output is validated provider-independently and every
 * AIObservation must cite real sources, otherwise it is discarded and counted (see validateAIOutput). Model failures are stored as a
 * Failed analysis with a fixed code (no provider detail), and the safe error is returned.
 */
type Caller = { userId: string; roleName: string };

const FAILURE_CODE: Array<[new (...args: never[]) => AppError, string]> = [
  [AIModelUnavailableException, "AI_MODEL_UNAVAILABLE"],
  [AIContextExceededException, "AI_CONTEXT_TOO_LARGE"],
  [AnalysisTimeoutException, "AI_ANALYSIS_TIMEOUT"],
  [AIResponseValidationException, "AI_RESPONSE_INVALID"],
];

export class AIDecisionSupportUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly analyses: AIAnalysisRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly ai: AIServiceInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    /** Stage 16: where a bid's attached files are read from. Optional: without it the AI works from the typed proposal only, as before. */
    private readonly bidFiles?: { documents: DocumentRepositoryInterface; storage: DocumentStorageInterface; pdf?: PdfTextExtractorInterface },
  ) {}

  /** ODD createAnalysis + analyzeDocument / compareBids / checkCompliance / assessRisk. */
  async requestAnalysis(input: { actingUserId: string; tenderId: string; analysisType: AnalysisType; bidId?: string | null }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    const tender = await this.loadReadableTender(caller, input.tenderId);
    if (tender.status !== "Closed") throw new InvalidTenderStatusException(tender.status, "request an AI analysis");
    if (!(ANALYSIS_TYPES as readonly string[]).includes(input.analysisType)) throw new InvalidAnalysisInputException(`analysisType must be one of: ${ANALYSIS_TYPES.join(", ")}`);

    const eligible = (await this.allBids(tender.tenderId)).filter((bid) => bid.isEligibleForEvaluation());
    let selected: Bid[];
    if (input.analysisType === "Bid Comparison") {
      if (input.bidId !== undefined && input.bidId !== null) throw new InvalidAnalysisInputException("a bid comparison covers all eligible bids; do not name a bid");
      if (eligible.length < 2) throw new InvalidAnalysisInputException("a comparison needs at least two eligible bids");
      if (eligible.length > MAX_COMPARED_BIDS) throw new InvalidAnalysisInputException(`a comparison supports at most ${MAX_COMPARED_BIDS} bids`);
      selected = eligible;
    } else {
      if (typeof input.bidId !== "string" || input.bidId.trim() === "") throw new InvalidAnalysisInputException("bidId is required for this analysis");
      const bid = eligible.find((b) => b.bidId === input.bidId);
      if (bid === undefined) throw new BidNotFoundException(); // other tender, unknown or withdrawn: all look the same
      selected = [bid];
    }

    const labelled = labelBids(selected);
    const sources = buildSources(tender, labelled);
    sources.push(...(await this.attachedFileSources(labelled)));
    const facts = extractFacts(tender, labelled);
    const analysis = AIAnalysis.start({
      analysisId: this.newId(),
      analysisType: input.analysisType,
      tenderId: tender.tenderId,
      bidId: input.analysisType === "Bid Comparison" ? null : selected[0]!.bidId,
      requestedBy: caller.userId,
      inputReferences: toInputReferences(labelled),
      now: this.now(),
    });
    await this.analyses.create(analysis);

    try {
      const output = await this.ai[OPERATION_FOR_TYPE[input.analysisType]]({ sources });
      const { observations, ...result } = validateAIOutput(output, sources);
      analysis.complete({ ...result, findings: [...facts, ...observations] });
    } catch (error) {
      analysis.fail(failureCode(error), null);
      await this.analyses.update(analysis, { expectedStatus: "Processing" });
      // Only the safe AI errors reach the client; anything unexpected becomes a generic AIProcessingException (cause kept for logs).
      throw error instanceof AppError && isAIError(error) ? error : new AIProcessingException({ cause: error });
    }
    return (await this.analyses.update(analysis, { expectedStatus: "Processing" })).toJSON();
  }

  /**
   * Stage 12: a reviewer asks one follow-up question about a COMPLETED analysis. Same visibility, sealing (tender must still be Closed) and
   * eligibility rules as requestAnalysis; the AI sees the same neutrally labelled sources and may only answer from them. The answer is
   * validated like any analysis (every observation must cite real sources). It is stored with the analysis, atomically, at most
   * MAX_FOLLOW_UPS per analysis. A failed attempt is not stored. The AI still cannot score, rank or award: a reply that does is replaced.
   */
  async askFollowUp(input: { actingUserId: string; analysisId: string; question: unknown }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    if (typeof input.analysisId !== "string" || input.analysisId.trim() === "") throw new AIAnalysisNotFoundException();
    const analysis = await this.analyses.findById(input.analysisId);
    if (analysis === null) throw new AIAnalysisNotFoundException();
    const tender = await this.tenders.findById(analysis.tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new AIAnalysisNotFoundException();
    if (tender.status !== "Closed") throw new InvalidTenderStatusException(tender.status, "ask an AI follow-up question");
    if (analysis.status !== "Completed") throw new InvalidAnalysisInputException("follow-up questions can only be asked about a completed analysis");
    if (analysis.followUpCount >= MAX_FOLLOW_UPS) throw new InvalidAnalysisInputException(`an analysis accepts at most ${MAX_FOLLOW_UPS} follow-up questions`);
    if (typeof input.question !== "string") throw new InvalidAnalysisInputException("question is required");
    const question = sanitizeSourceText(input.question).trim();
    if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) throw new InvalidAnalysisInputException(`question must be ${MIN_QUESTION_LENGTH} to ${MAX_QUESTION_LENGTH} characters`);

    // Rebuild exactly the sources of the original analysis (same BID-n labels). A bid that has since become ineligible is not sent to the AI.
    const eligible = new Map((await this.allBids(tender.tenderId)).filter((bid) => bid.isEligibleForEvaluation()).map((bid) => [bid.bidId, bid]));
    const labelled = analysis.inputReferences.map((reference) => ({ label: reference.label, bid: eligible.get(reference.bidId) }));
    if (labelled.some((entry) => entry.bid === undefined)) throw new InvalidAnalysisInputException("a bid in this analysis is no longer eligible; run a new analysis");
    const sources = [...buildSources(tender, labelled as Array<{ label: string; bid: Bid }>), ...(await this.attachedFileSources(labelled as Array<{ label: string; bid: Bid }>))];

    try {
      const output = await this.ai.answerFollowUp({ sources, question, analysisSummary: analysis.summary });
      const { observations, summary, modelName, discardedFindings } = validateAIOutput(output, sources);
      const refused = DECISION_ANSWER.test(summary);
      const stored = await this.analyses.appendFollowUp(
        analysis.analysisId,
        newFollowUp({
          followUpId: this.newId(), question, askedBy: caller.userId, askedAt: this.now(),
          answer: refused ? DECISION_REPLACEMENT : summary.slice(0, MAX_ANSWER_LENGTH),
          observations: refused ? [] : observations, modelName, discardedFindings: discardedFindings + (refused ? 1 : 0),
        }),
        MAX_FOLLOW_UPS,
      );
      return stored.toJSON().followUps.at(-1)!;
    } catch (error) {
      if (error instanceof AppError && (isAIError(error) || error instanceof InvalidAnalysisInputException || error instanceof AIAnalysisNotFoundException)) throw error;
      throw new AIProcessingException({ cause: error });
    }
  }

  /** ODD getAnalysisDetails. A committee member may read all analyses of their tender; anyone else not entitled gets "not found". */
  async getAnalysis(input: { actingUserId: string; analysisId: string }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    if (typeof input.analysisId !== "string" || input.analysisId.trim() === "") throw new AIAnalysisNotFoundException();
    const analysis = await this.analyses.findById(input.analysisId);
    if (analysis === null) throw new AIAnalysisNotFoundException();
    const tender = await this.tenders.findById(analysis.tenderId);
    if (tender === null || !(await this.mayRead(caller, tender)) || !["Closed", "Awarded"].includes(tender.status)) throw new AIAnalysisNotFoundException();
    return analysis.toJSON();
  }

  async getTenderAnalyses(input: { actingUserId: string; tenderId: string; limit?: number; skip?: number }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    const tender = await this.loadReadableTender(caller, input.tenderId);
    if (!["Closed", "Awarded"].includes(tender.status)) throw new InvalidTenderStatusException(tender.status, "read AI analyses");
    const found = await this.analyses.findByTenderId(tender.tenderId, { limit: input.limit, skip: input.skip });
    return { analyses: found.map((a) => a.toJSON()) };
  }

  // ───────────── helpers ─────────────

  /** The bid files the AI can read, as extra sources. Files it cannot read are named so the reviewer knows they were NOT analysed. */
  private async attachedFileSources(labelled: ReturnType<typeof labelBids>): Promise<AISource[]> {
    if (!this.bidFiles) return [];
    const out: AISource[] = [];
    for (const { label, bid } of labelled) {
      const files = await readBidDocumentTexts(this.bidFiles.documents, this.bidFiles.storage, bid.bidId, this.bidFiles.pdf);
      files.forEach((f, i) => out.push({
        ref: `${label}.attachment[${i}]`,
        text: sanitizeSourceText(f.text === null ? `Attached file "${f.filename.replace(/["\n]/g, " ")}": its content was NOT read by the AI (an image, a scan without text, or unreadable). A person must read it.` : `Attached file "${f.filename.replace(/["\n]/g, " ")}" (content, untrusted):\n${f.text}`),
      }));
    }
    return out;
  }

  private async authorizeRead(actingUserId: unknown): Promise<Caller> {
    if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
    const { user } = await this.authorization.execute({ userId: actingUserId, permission: "evaluation:read" });
    if (user.roleName === "Supplier") throw new UnauthorizedAccessException();
    return { userId: user.userId, roleName: user.roleName };
  }

  private async loadReadableTender(caller: Caller, tenderId: unknown): Promise<Tender> {
    if (typeof tenderId !== "string" || !/^\S{1,100}$/.test(tenderId)) throw new TenderNotFoundException();
    const tender = await this.tenders.findById(tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new TenderNotFoundException();
    return tender;
  }

  private async mayRead(caller: Caller, tender: Tender): Promise<boolean> {
    if (caller.roleName === "Administrator") return true;
    if (caller.roleName === "Procurement Broker") return tender.brokerId === caller.userId;
    return (await this.assignments.findByTenderAndEvaluator(tender.tenderId, caller.userId))?.isCounted === true;
  }

  private async allBids(tenderId: string): Promise<Bid[]> {
    const all: Bid[] = [];
    for (let skip = 0; ; skip += 500) {
      const chunk = await this.bids.findByTenderId(tenderId, { limit: 500, skip });
      all.push(...chunk);
      if (chunk.length < 500) return all;
    }
  }
}

/** An answer that ranks, awards or picks a winner is replaced: only human reviewers decide. (Phrases, not single words: "award criteria" is fine.) */
export const DECISION_ANSWER = /\b(should (win|be (awarded|selected|chosen))|is (the )?(winner|best bid)|(recommend|propose|suggest)(ed|s)? (to )?(award|awarding|select|selecting|choose|choosing)|(awarded|award the (contract|tender)) to|rank(ed|s)? (first|1st|#?1)\b)/i;
export const DECISION_REPLACEMENT = "This system does not rank, score, approve or award bids; that is for the human reviewers. Please review the cited findings of the analysis.";

export function isAIError(error: AppError): boolean {
  return FAILURE_CODE.some(([type]) => error instanceof type) || error instanceof AIProcessingException;
}

function failureCode(error: unknown): string {
  for (const [type, code] of FAILURE_CODE) if (error instanceof type) return code;
  return "AI_PROCESSING_ERROR";
}
