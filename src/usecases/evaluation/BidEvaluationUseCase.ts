import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import type { AwardPreparationTriggerInterface } from "@/interfaces/services/AwardPreparationTriggerInterface";
import type { Bid, ComplianceStatus } from "@/entities/Bid";
import { Evaluation, normalizeEvaluationQuery } from "@/entities/Evaluation";
import { EvaluationReport } from "@/entities/EvaluationReport";
import type { Reevaluation } from "@/entities/Reevaluation";
import { analyseBidCriteria } from "@/entities/CollectiveAnalysis";
import { DeliberationRecord, DELIBERATION_KINDS } from "@/entities/DeliberationRecord";
import type { DeliberationRecordRepositoryInterface } from "@/interfaces/repositories/DeliberationRecordRepositoryInterface";
import { computeEvaluationResults, type RankedBid } from "@/entities/EvaluationResults";
import type { EvaluationSetup } from "@/entities/EvaluationSetup";
import {
  BidNotFoundException,
  EvaluationNotFoundException,
  EvaluationPreconditionException,
  EvaluationReportNotFoundException,
  EvaluationSetupNotFoundException,
  IncompleteEvaluationException,
  InvalidDeliberationRecordException,
  InvalidEvaluationScoreException,
  InvalidTenderStatusException,
  TenderNotFoundException,
  UnauthorizedAccessException,
  UnauthorizedEvaluatorException,
} from "@/entities/exceptions";
import { MIN_COMMITTEE_MEMBERS } from "@/entities/CommitteeAssignment";
import type { Tender } from "@/entities/Tender";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { EvaluationRepositoryInterface } from "@/interfaces/repositories/EvaluationRepositoryInterface";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import { isApproverOf } from "@/usecases/award/awardAccess";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { completeReevaluationIfReportExists } from "./reevaluationRecovery";

/**
 * ODD: usecases.BidEvaluationUseCase (SRS UC-06), with the approved Stage 3 decisions.
 *
 * WRITES (createEvaluation, submitScores, completeEvaluation, submitReport) need permission `evaluation:manage`, which only the
 * Evaluation Committee holds. A Broker or Administrator can therefore never create or change a score. A member may write only when:
 *   1. the tender is Closed (bids are open) and the committee has not yet submitted its report;
 *   2. the member has an Active assignment on THAT tender and has declared no conflict of interest;
 *   3. the tender has at least three such members;
 *   4. the tender's EvaluationSetup exists and is older than every bid (criteria were fixed before bids were submitted);
 *   5. the bid is eligible (Bid.isEligibleForEvaluation(): a withdrawn bid is never evaluated).
 * A member can create, change and complete ONLY their own evaluations (another member's looks like "not found").
 *
 * READS (`evaluation:read`): Administrator; the Broker who owns the tender; an assigned, conflict-free committee member. Suppliers are
 * denied. Everything stays sealed until the tender is Closed or Awarded. Committee members can read all evaluations of their tender.
 *
 * RESULTS (computeEvaluationResults) and the REPORT are decision support: the system ranks, and the committee submits a report and a
 * recommendation. NOTHING here approves, rejects or awards: that belongs to a separate endorsing body that has no role or permission yet.
 * The report's recommended bid must be the top-ranked qualified bid (lowest evaluated price for Goods/Works, highest weighted total for
 * Consultancy); with a tie at the top, no recommendation is accepted because no tie-break rule is documented. AI plays no part.
 */
const UNSEALED = ["Closed", "Awarded"] as const;

type Caller = { userId: string; roleName: string };

export interface ScoreChanges {
  technicalScore?: number;
  financialScore?: number;
  complianceResult?: ComplianceStatus;
  comments?: string;
  /** Stage 10.3A: scores per criterion of the tender's methodology (only for a tender that has criteria). */
  criterionScores?: Array<{ criterionId: string; score: number; comment?: string; evidenceReference?: string }>;
}

export class BidEvaluationUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly evaluations: EvaluationRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly setups: EvaluationSetupRepositoryInterface,
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly newId: () => string = generateId,
    /** Stage 6C: internal hook that prepares a PendingApproval award once a report exists. Optional; never able to fail a submission. */
    private readonly awardPreparation?: AwardPreparationTriggerInterface,
    /**
     * Stage 6F: reevaluations. Optional so that code built without it keeps the original behaviour (one round, one report). When given, an
     * Open reevaluation of the tender whose `previousReportId` is the CURRENT report re-opens evaluation as round `round` (>= 2).
     */
    private readonly reevaluations?: ReevaluationRepositoryInterface,
    /** Stage 7: told AFTER the report is stored. Never throws, never changes the result. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
    /** Stage 10.3A: the committee's collective discussion log. Optional: without it the deliberation endpoints are unavailable. */
    private readonly deliberations?: DeliberationRecordRepositoryInterface,
    /** Lets the tender's assigned award approver READ its evaluation (and nothing else). */
    private readonly authorities?: AwardApprovalAuthorityRepositoryInterface,
  ) {}

  // ───────────── writes (Evaluation Committee) ─────────────

  /** ODD createEvaluation(bidId). */
  async createEvaluation(input: { actingUserId: string; bidId: string }) {
    const member = await this.authorizeCommittee(input?.actingUserId);
    const bid = await this.loadBid(input.bidId);
    const { setup, round } = await this.requireEvaluationContext(member, bid.tenderId);
    const evaluation = Evaluation.create({ evaluationId: this.newId(), bid, evaluatorId: member.userId, methodology: setup.method, now: new Date(), round });
    return (await this.evaluations.create(evaluation)).toJSON();
  }

  /** ODD submitScores(id, request): technical score, financial score (weighted only), compliance, comments. */
  async submitScores(input: { actingUserId: string; evaluationId: string; changes: ScoreChanges }) {
    const member = await this.authorizeCommittee(input?.actingUserId);
    const evaluation = await this.loadOwnEvaluation(member.userId, input.evaluationId);
    const { setup, round } = await this.requireEvaluationContext(member, evaluation.tenderId);
    this.requireCurrentRound(evaluation, round);
    await this.requireEligibleBid(evaluation.bidId);

    const changes = input.changes ?? {};
    const provided = (["technicalScore", "financialScore", "complianceResult", "comments", "criterionScores"] as const).filter((k) => changes[k] !== undefined);
    if (provided.length === 0) throw new InvalidEvaluationScoreException(["at least one field is required"]);
    // Stage 10.3A: with criteria, the technical score is COMPUTED from the criterion scores; without, the original single score is used.
    if (setup.criteria.length > 0 && changes.technicalScore !== undefined) throw new InvalidEvaluationScoreException(["the technical score is calculated from the criteria; score each criterion instead"]);
    if (setup.criteria.length === 0 && changes.criterionScores !== undefined) throw new InvalidEvaluationScoreException(["this tender has no evaluation criteria"]);
    if (changes.financialScore !== undefined && setup.method !== "WeightedTechnicalFinancial") {
      throw new InvalidEvaluationScoreException(["financialScore does not apply to the lowest-evaluated-price method"]);
    }
    const expectedStatus = evaluation.evaluationStatus;
    if (changes.technicalScore !== undefined) evaluation.assessTechnicalProposal(changes.technicalScore);
    for (const item of changes.criterionScores ?? []) evaluation.scoreCriterion(setup.criteria, item);
    if (changes.financialScore !== undefined) evaluation.assessFinancialProposal(changes.financialScore);
    if (changes.complianceResult !== undefined) evaluation.checkCompliance(changes.complianceResult);
    if (changes.comments !== undefined) evaluation.addComments(changes.comments);
    if (setup.method === "WeightedTechnicalFinancial" && evaluation.technicalScore !== null && evaluation.financialScore !== null) {
      evaluation.calculateTotalScore(setup.technicalWeight ?? 0, setup.financialWeight ?? 0);
    }
    return (await this.evaluations.update(evaluation, { expectedStatus })).toJSON();
  }

  /** ODD completeEvaluation(id). */
  async completeEvaluation(input: { actingUserId: string; evaluationId: string }) {
    const member = await this.authorizeCommittee(input?.actingUserId);
    const evaluation = await this.loadOwnEvaluation(member.userId, input.evaluationId);
    const { setup, round } = await this.requireEvaluationContext(member, evaluation.tenderId);
    this.requireCurrentRound(evaluation, round);
    await this.requireEligibleBid(evaluation.bidId);
    const unscored = setup.criteria.filter((c) => !evaluation.criterionScores.some((s) => s.criterionId === c.criterionId));
    if (unscored.length > 0) throw new IncompleteEvaluationException(unscored.map((c) => `criterion "${c.name}"`));
    const expectedStatus = evaluation.evaluationStatus;
    evaluation.complete();
    const saved = await this.evaluations.update(evaluation, { expectedStatus });
    await this.announceCollectiveReadiness(evaluation.tenderId, setup, round);
    return saved.toJSON();
  }

  /** Stage 10.3A: when the LAST individual evaluation of the round is complete, tell the committee once (idempotent per round). Never fails the completion. */
  private async announceCollectiveReadiness(tenderId: string, setup: EvaluationSetup, round: number): Promise<void> {
    try {
      const ranking = await this.computeResults(tenderId, setup, await this.countedMemberIds(tenderId), round);
      if (ranking.length === 0 || ranking.some((r) => !r.fullyEvaluated)) return;
      await this.events.record({ type: "committee.collective_ready", entityType: "tender_evaluation", entityId: tenderId, references: { tenderId }, actorUserId: null, occurredAt: new Date(), discriminator: `round-${round}` });
    } catch {
      // best effort: the completion is already stored
    }
  }

  /** The committee's report and recommendation for a tender (see the class comment for the rules). */
  async submitReport(input: { actingUserId: string; tenderId: string; recommendedBidId: string | null; summary: string }) {
    const member = await this.authorizeCommittee(input?.actingUserId);
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const { setup, memberIds, round, open, previous } = await this.requireEvaluationContext(member, tenderId);

    const ranking = await this.computeResults(tenderId, setup, memberIds, round);
    if (ranking.length === 0) throw new EvaluationPreconditionException("the tender has no bid eligible for evaluation");
    const unfinished = ranking.filter((row) => !row.fullyEvaluated);
    if (unfinished.length > 0) throw new EvaluationPreconditionException(`${unfinished.length} bid(s) are not yet fully evaluated by every committee member`);

    const top = ranking.find((row) => row.rank === 1) ?? null;
    const recommended = input.recommendedBidId ?? null;
    if (top === null) {
      if (recommended !== null) throw new EvaluationPreconditionException("no bid qualified, so no bid can be recommended");
    } else {
      if (top.tied) throw new EvaluationPreconditionException("the top-ranked bids are tied and no tie-break rule is defined");
      if (recommended !== top.bidId) throw new EvaluationPreconditionException("the recommended bid must be the top-ranked qualified bid");
    }
    const report = EvaluationReport.submit({
      reportId: this.newId(),
      tenderId,
      submittedBy: member.userId,
      submittedAt: new Date(),
      recommendedBidId: recommended,
      summary: input.summary,
      ranking,
      // Stage 6F: a replacement report supersedes the previous one; the previous report is never edited or deleted.
      version: round,
      supersedesReportId: previous?.reportId ?? null,
      reevaluationId: open?.reevaluationId ?? null,
    });
    let saved: EvaluationReport;
    try {
      saved = await this.reports.create(report);
    } catch (error) {
      // A concurrent submission may have stored this round's report already: finish its bookkeeping, then report the conflict as usual.
      if (this.reevaluations !== undefined) await completeReevaluationIfReportExists(this.reevaluations, this.reports, tenderId, new Date()).catch(() => false);
      throw error;
    }
    if (open !== null && this.reevaluations !== undefined) {
      // CRASH WINDOW: the report is stored but the reevaluation is not yet Completed. Not fatal: every write path heals it (idempotent).
      try {
        open.complete(saved.reportId, new Date());
        await this.reevaluations.complete(open);
      } catch {
        // left Open; completeReevaluationIfReportExists finishes it on the next write
      }
    }
    await this.events.record({
      type: saved.version > 1 ? "evaluation.report.replaced" : "evaluation.report.completed", entityType: "evaluation_report", entityId: saved.reportId,
      references: { reportId: saved.reportId, tenderId, ...(saved.reevaluationId ? { reevaluationId: saved.reevaluationId } : {}) }, actorUserId: member.userId, occurredAt: new Date(),
    });
    try {
      await this.awardPreparation?.onEvaluationReportSubmitted(tenderId);
    } catch {
      // The report is already stored and is final; a failed preparation is retried later and must not change this result.
    }
    return saved.toJSON();
  }

  // ───────────── reads ─────────────

  /** Admin confirms committee evaluation is finished and moves tender to award-approval stage by submitting the official report. */
  async finalizeEvaluation(input: { actingUserId: string; tenderId: string }) {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "user:manage" });
    if (granted.user.roleName !== "Administrator") throw new UnauthorizedAccessException();
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const tender = await this.tenders.findById(tenderId);
    if (tender === null) throw new TenderNotFoundException();
    if (tender.status !== "Closed") throw new InvalidTenderStatusException(tender.status, "finalize evaluation");
    if (this.reevaluations !== undefined) await completeReevaluationIfReportExists(this.reevaluations, this.reports, tenderId, new Date());
    const previous = await this.reports.findByTenderId(tenderId);
    let round = 1;
    let open: Reevaluation | null = null;
    if (previous !== null) {
      open = this.reevaluations === undefined ? null : await this.reevaluations.findOpenByTenderId(tenderId);
      if (open === null || open.previousReportId !== previous.reportId || open.round !== previous.version + 1) {
        throw new EvaluationPreconditionException("the committee has already submitted its report");
      }
      round = open.round;
    }
    const memberIds = await this.countedMemberIds(tenderId);
    if (memberIds.length < MIN_COMMITTEE_MEMBERS) throw new EvaluationPreconditionException(`at least ${MIN_COMMITTEE_MEMBERS} conflict-free committee members are required`);
    const setup = await this.setups.findByTenderId(tenderId);
    if (setup === null) throw new EvaluationPreconditionException("no evaluation methodology has been defined for this tender");
    const bids = await fetchAll((skip) => this.bids.findByTenderId(tenderId, { limit: 500, skip }));
    if (bids.some((bid) => bid.submissionDate.getTime() < setup.updatedAt.getTime())) throw new EvaluationPreconditionException("the evaluation methodology was changed after bids were submitted");
    const ranking = await this.computeResults(tenderId, setup, memberIds, round);
    if (ranking.length === 0) throw new EvaluationPreconditionException("the tender has no bid eligible for evaluation");
    const unfinished = ranking.filter((row) => !row.fullyEvaluated);
    if (unfinished.length > 0) throw new EvaluationPreconditionException(`${unfinished.length} bid(s) are not yet fully evaluated by every committee member`);
    const top = ranking.find((row) => row.rank === 1) ?? null;
    if (top?.tied) throw new EvaluationPreconditionException("the top-ranked bids are tied and no tie-break rule is defined");
    const recommended = top?.bidId ?? null;
    const report = EvaluationReport.submit({
      reportId: this.newId(), tenderId, submittedBy: granted.user.userId, submittedAt: new Date(),
      recommendedBidId: recommended,
      summary: "Evaluation finalized by Administrator after all committee members completed their evaluations. Ranking is computed from submitted committee scores; award decision remains a human approval step.",
      ranking, version: round, supersedesReportId: previous?.reportId ?? null, reevaluationId: open?.reevaluationId ?? null,
    });
    let saved: EvaluationReport;
    try { saved = await this.reports.create(report); } catch (error) {
      if (this.reevaluations !== undefined) await completeReevaluationIfReportExists(this.reevaluations, this.reports, tenderId, new Date()).catch(() => false);
      throw error;
    }
    if (open !== null && this.reevaluations !== undefined) {
      try { open.complete(saved.reportId, new Date()); await this.reevaluations.complete(open); } catch { /* heal later */ }
    }
    await this.events.record({ type: saved.version > 1 ? "evaluation.report.replaced" : "evaluation.report.completed", entityType: "evaluation_report", entityId: saved.reportId, references: { reportId: saved.reportId, tenderId, ...(saved.reevaluationId ? { reevaluationId: saved.reevaluationId } : {}) }, actorUserId: granted.user.userId, occurredAt: new Date() });
    try { await this.awardPreparation?.onEvaluationReportSubmitted(tenderId); } catch { /* report is final */ }
    return saved.toJSON();
  }

  /** ODD EvaluationController.getEvaluation(id). */
  async getEvaluation(input: { actingUserId: string; evaluationId: string }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    if (typeof input.evaluationId !== "string" || input.evaluationId.trim() === "") throw new EvaluationNotFoundException();
    const evaluation = await this.evaluations.findById(input.evaluationId);
    if (evaluation === null) throw new EvaluationNotFoundException();
    const tender = await this.tenders.findById(evaluation.tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new EvaluationNotFoundException();
    // Committee members keep their scoring independent: they see only their own evaluations (the ranking shows combined means).
    if (caller.roleName === "Evaluation Committee" && evaluation.evaluatorId !== caller.userId) throw new EvaluationNotFoundException();
    assertUnsealed(tender, "read evaluation");
    return evaluation.toJSON();
  }

  /** ODD EvaluationController.getTenderEvaluations(tenderId). Newest first. */
  async getTenderEvaluations(input: { actingUserId: string; tenderId: string; limit?: number; skip?: number }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const query = normalizeEvaluationQuery({ limit: input.limit, skip: input.skip });
    const tender = await this.tenders.findById(tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new TenderNotFoundException();
    assertUnsealed(tender, "list evaluations");
    const found = await this.evaluations.findByTenderId(tenderId, query);
    const visible = caller.roleName === "Evaluation Committee" ? found.filter((e) => e.evaluatorId === caller.userId) : found;
    return { evaluations: visible.map((e) => e.toJSON()), ...query };
  }

  /** The computed ranking (decision support). Needs the methodology; counts only conflict-free members. */
  async getResults(input: { actingUserId: string; tenderId: string; round?: number }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const tender = await this.tenders.findById(tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new TenderNotFoundException();
    assertUnsealed(tender, "read evaluation results");
    const setup = await this.setups.findByTenderId(tenderId);
    if (setup === null) throw new EvaluationSetupNotFoundException();
    const memberIds = await this.countedMemberIds(tenderId);
    const round = input.round ?? (await this.currentRound(tenderId));
    if (!Number.isInteger(round) || round < 1) throw new InvalidEvaluationScoreException(["round must be a positive integer"]);
    const ranking = await this.computeResults(tenderId, setup, memberIds, round);
    const collectiveReady = ranking.length > 0 && ranking.every((r) => r.fullyEvaluated);
    // A committee member must not see the combined ranking until EVERY member has finished: seeing it early would anchor their own scoring.
    const visible = caller.roleName === "Evaluation Committee" && !collectiveReady ? [] : ranking;
    return { method: setup.method, round, countedMembers: memberIds.length, requiredMembers: MIN_COMMITTEE_MEMBERS, collectiveReady, ranking: visible };
  }

  /** The CURRENT report, or (with `version`) a specific version. Superseded versions stay readable. */
  async getReport(input: { actingUserId: string; tenderId: string; version?: number }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const tender = await this.tenders.findById(tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new TenderNotFoundException();
    assertUnsealed(tender, "read evaluation report");
    if (input.version !== undefined && (!Number.isInteger(input.version) || input.version < 1)) throw new InvalidEvaluationScoreException(["version must be a positive integer"]);
    const report = input.version === undefined ? await this.reports.findByTenderId(tenderId) : await this.reports.findByTenderIdAndVersion(tenderId, input.version);
    if (report === null) throw new EvaluationReportNotFoundException();
    return report.toJSON();
  }

  // ───────────── Stage 10.3A: committee progress and the collective stage ─────────────

  /**
   * Progress of the committee, WITHOUT any score: Administrator, the owning Broker and the tender's counted members. Per member: how many
   * of the eligible bids they have completed. Conflict details are never included (only whether a declaration was made).
   */
  async getProgress(input: { actingUserId: string; tenderId: string }) {
    const caller = await this.authorizeRead(input?.actingUserId);
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const tender = await this.tenders.findById(tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new TenderNotFoundException();
    const assignments = (await this.assignments.findByTenderId(tenderId)).filter((a) => a.status === "Active");
    const round = await this.currentRound(tenderId);
    const bids = (await fetchAll((skip) => this.bids.findByTenderId(tenderId, { limit: 500, skip }))).filter((b) => b.isEligibleForEvaluation());
    const evaluations = (await fetchAll((skip) => this.evaluations.findByTenderId(tenderId, { limit: 500, skip }))).filter((e) => e.round === round);
    const members = assignments.map((a) => {
      const mine = evaluations.filter((e) => e.evaluatorId === a.evaluatorId && bids.some((b) => b.bidId === e.bidId));
      return {
        evaluatorId: a.evaluatorId,
        declaration: a.declaration === null ? "Pending" : a.declaration.hasConflict ? "Conflict declared" : "No conflict",
        counted: a.isCounted,
        evaluationDeadline: a.evaluationDeadline ? a.evaluationDeadline.toISOString() : null,
        totalBids: bids.length,
        completed: mine.filter((e) => e.evaluationStatus === "Completed").length,
        inProgress: mine.filter((e) => e.evaluationStatus !== "Completed").length,
      };
    });
    const counted = members.filter((m) => m.counted);
    const ready = bids.length > 0 && counted.length >= MIN_COMMITTEE_MEMBERS && counted.every((m) => m.completed === bids.length);
    const report = await this.reports.findByTenderId(tenderId);
    return { tenderId, round, eligibleBids: bids.length, requiredMembers: MIN_COMMITTEE_MEMBERS, members, collectiveReady: ready, reportSubmitted: report !== null && report.version >= round };
  }

  /**
   * The collective stage for a counted committee member, only when every counted member has completed every eligible bid. Shows, per bid,
   * each member's criterion scores, the mean, the spread and any FLAGGED discrepancy, plus the methodology's ranking. It aggregates exactly
   * as the methodology says (mean of members, weights from the criteria) and never substitutes another method. It approves nothing.
   */
  async getCollectiveSummary(input: { actingUserId: string; tenderId: string }) {
    const member = await this.authorizeCommittee(input?.actingUserId);
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const tender = await this.tenders.findById(tenderId);
    if (tender === null) throw new TenderNotFoundException();
    const mine = await this.assignments.findByTenderAndEvaluator(tenderId, member.userId);
    if (mine === null || !mine.isCounted) throw new UnauthorizedEvaluatorException();
    assertUnsealed(tender, "read the collective evaluation");
    const setup = await this.setups.findByTenderId(tenderId);
    if (setup === null) throw new EvaluationSetupNotFoundException();
    const memberIds = await this.countedMemberIds(tenderId);
    const round = await this.currentRound(tenderId);
    const bids = await fetchAll((skip) => this.bids.findByTenderId(tenderId, { limit: 500, skip }));
    const evaluations = (await fetchAll((skip) => this.evaluations.findByTenderId(tenderId, { limit: 500, skip }))).filter((e) => e.round === round);
    const ranking = computeEvaluationResults({ setup, bids, evaluations, memberIds });
    if (ranking.length === 0 || ranking.some((r) => !r.fullyEvaluated)) throw new EvaluationPreconditionException("the collective evaluation opens when every member has completed every bid");
    const done = evaluations.filter((e) => e.evaluationStatus === "Completed" && memberIds.includes(e.evaluatorId));
    return {
      tenderId, round, method: setup.method, minimumTechnicalScore: setup.minimumTechnicalScore, technicalWeight: setup.technicalWeight, financialWeight: setup.financialWeight,
      aggregation: setup.method === "WeightedTechnicalFinancial" ? "Mean of the members' scores per bid; weighted total of technical and financial scores; highest total ranks first." : "Mean of the members' technical scores for qualification; qualified bids are ranked by lowest evaluated price.",
      criteria: setup.criteria,
      bids: ranking.map((row) => ({ ...row, criteria: analyseBidCriteria(setup.criteria, done.filter((e) => e.bidId === row.bidId)) })),
    };
  }

  /** Append one entry to the committee's discussion (counted member, after the individual stage, before the report). Changes no score. */
  async recordDeliberation(input: { actingUserId: string; tenderId: string; kind: string; note: string; bidId?: string | null; criterionId?: string | null }) {
    if (this.deliberations === undefined) throw new EvaluationPreconditionException("deliberation records are not available");
    const summary = await this.getCollectiveSummary(input); // same authorization, readiness and visibility rules
    const bidId = input.bidId ?? null;
    const criterionId = input.criterionId ?? null;
    const row = bidId === null ? null : summary.bids.find((b) => b.bidId === bidId);
    if (bidId !== null && row === undefined) throw new InvalidDeliberationRecordException(["bidId is not a bid of this tender"]);
    if (criterionId !== null && !row?.criteria.some((c) => c.criterionId === criterionId)) throw new InvalidDeliberationRecordException(["criterionId is not a criterion of this tender"]);
    if (!(DELIBERATION_KINDS as readonly unknown[]).includes(input.kind)) throw new InvalidDeliberationRecordException([`kind must be one of: ${DELIBERATION_KINDS.join(", ")}`]);
    const report = await this.reports.findByTenderId(input.tenderId);
    if (report !== null && report.version >= summary.round) throw new EvaluationPreconditionException("the committee has already submitted its report");
    const record = DeliberationRecord.record({ recordId: this.newId(), tenderId: input.tenderId, round: summary.round, bidId, criterionId, kind: input.kind as (typeof DELIBERATION_KINDS)[number], note: input.note, recordedBy: input.actingUserId, now: new Date() });
    return (await this.deliberations.create(record)).toJSON();
  }

  /** The discussion log of the current round. The committee's private working record: only the tender's counted members read it. */
  async listDeliberations(input: { actingUserId: string; tenderId: string }) {
    const caller = await this.authorizeCommittee(input?.actingUserId);
    const tenderId = this.requireId(input.tenderId, "tenderId");
    const tender = await this.tenders.findById(tenderId);
    if (tender === null || !(await this.mayRead(caller, tender))) throw new TenderNotFoundException();
    assertUnsealed(tender, "read deliberation records");
    if (this.deliberations === undefined) return { records: [] };
    return { records: (await this.deliberations.findByTenderId(tenderId, await this.currentRound(tenderId), 500)).map((r) => r.toJSON()) };
  }

  // ───────────── helpers ─────────────

  private async authorizeCommittee(actingUserId: string): Promise<Caller> {
    const granted = await this.authorization.execute({ userId: actingUserId, permission: "evaluation:manage" });
    if (granted.user.roleName !== "Evaluation Committee") throw new UnauthorizedAccessException();
    return granted.user;
  }

  private async authorizeRead(actingUserId: string): Promise<Caller> {
    const granted = await this.authorization.execute({ userId: actingUserId, permission: "evaluation:read" });
    const { roleName } = granted.user;
    if (roleName === "Administrator" || roleName === "Procurement Broker" || roleName === "Evaluation Committee") return granted.user;
    throw new UnauthorizedAccessException(); // Supplier: no documented rule, fail closed
  }

  private async mayRead(caller: Caller, tender: Tender): Promise<boolean> {
    if (caller.roleName === "Administrator") return true;
    if (caller.roleName === "Procurement Broker") return tender.brokerId === caller.userId || (await isApproverOf(this.authorities, tender.tenderId, caller.userId));
    return (await this.assignments.findByTenderAndEvaluator(tender.tenderId, caller.userId))?.isCounted === true;
  }

  private async countedMemberIds(tenderId: string): Promise<string[]> {
    return (await this.assignments.findByTenderId(tenderId)).filter((a) => a.isCounted).map((a) => a.evaluatorId);
  }

  /** Every rule that must hold before a member may write for a tender; returns the methodology and the counted members. */
  private async requireEvaluationContext(member: Caller, tenderId: string): Promise<{ setup: EvaluationSetup; memberIds: string[]; round: number; open: Reevaluation | null; previous: EvaluationReport | null }> {
    const tender = await this.tenders.findById(tenderId);
    if (tender === null) throw new TenderNotFoundException();
    const mine = await this.assignments.findByTenderAndEvaluator(tenderId, member.userId);
    if (mine === null || !mine.isCounted) throw new UnauthorizedEvaluatorException();
    if (tender.status !== "Closed") throw new InvalidTenderStatusException(tender.status, "evaluate bids");
    if (this.reevaluations !== undefined) await completeReevaluationIfReportExists(this.reevaluations, this.reports, tenderId, new Date());
    // ACTIVE ROUND: no report yet = round 1. A report exists = evaluation is open again only while a reevaluation that was started FROM
    // that current report is Open (then round = its round). Any other state means the report is final.
    const previous = await this.reports.findByTenderId(tenderId);
    let round = 1;
    let open: Reevaluation | null = null;
    if (previous !== null) {
      open = this.reevaluations === undefined ? null : await this.reevaluations.findOpenByTenderId(tenderId);
      if (open === null || open.previousReportId !== previous.reportId || open.round !== previous.version + 1) {
        throw new EvaluationPreconditionException("the committee has already submitted its report");
      }
      round = open.round;
    }

    const memberIds = await this.countedMemberIds(tenderId);
    if (memberIds.length < MIN_COMMITTEE_MEMBERS) throw new EvaluationPreconditionException(`at least ${MIN_COMMITTEE_MEMBERS} conflict-free committee members are required`);

    const setup = await this.setups.findByTenderId(tenderId);
    if (setup === null) throw new EvaluationPreconditionException("no evaluation methodology has been defined for this tender");
    const bids = await fetchAll((skip) => this.bids.findByTenderId(tenderId, { limit: 500, skip }));
    if (bids.some((bid) => bid.submissionDate.getTime() < setup.updatedAt.getTime())) {
      throw new EvaluationPreconditionException("the evaluation methodology was changed after bids were submitted");
    }
    return { setup, memberIds, round, open, previous };
  }

  /** The round a reader sees by default: the current report's version, or 1 while no report exists. */
  private async currentRound(tenderId: string): Promise<number> {
    const current = await this.reports.findByTenderId(tenderId);
    if (current === null) return 1;
    const open = this.reevaluations === undefined ? null : await this.reevaluations.findOpenByTenderId(tenderId);
    return open !== null && open.previousReportId === current.reportId ? open.round : current.version;
  }

  /** Evaluations of an earlier round are history: they are never edited or completed again. */
  private requireCurrentRound(evaluation: Evaluation, round: number): void {
    if (evaluation.round !== round) throw new EvaluationPreconditionException("this evaluation belongs to an earlier evaluation round and can no longer be changed");
  }

  private async computeResults(tenderId: string, setup: EvaluationSetup, memberIds: string[], round: number): Promise<RankedBid[]> {
    const bids = await fetchAll((skip) => this.bids.findByTenderId(tenderId, { limit: 500, skip }));
    const evaluations = (await fetchAll((skip) => this.evaluations.findByTenderId(tenderId, { limit: 500, skip }))).filter((e) => e.round === round);
    return computeEvaluationResults({ setup, bids, evaluations, memberIds });
  }

  private async loadBid(bidId: unknown): Promise<Bid> {
    if (typeof bidId !== "string" || bidId.trim() === "") throw new BidNotFoundException();
    const bid = await this.bids.findById(bidId);
    if (bid === null) throw new BidNotFoundException();
    return bid;
  }

  private async requireEligibleBid(bidId: string): Promise<void> {
    const bid = await this.loadBid(bidId);
    if (!bid.isEligibleForEvaluation()) throw new BidNotFoundException(); // never evaluated, never changed
  }

  /** Another member's evaluation looks exactly like one that does not exist. */
  private async loadOwnEvaluation(userId: string, evaluationId: unknown): Promise<Evaluation> {
    if (typeof evaluationId !== "string" || evaluationId.trim() === "") throw new EvaluationNotFoundException();
    const evaluation = await this.evaluations.findById(evaluationId);
    if (evaluation === null || evaluation.evaluatorId !== userId) throw new EvaluationNotFoundException();
    return evaluation;
  }

  private requireId(value: unknown, field: string): string {
    if (typeof value !== "string" || !/^\S{1,100}$/.test(value)) throw new InvalidEvaluationScoreException([`${field} is required (1 to 100 characters, no spaces)`]);
    return value;
  }
}

function assertUnsealed(tender: Tender, operation: string): void {
  if (!(UNSEALED as readonly string[]).includes(tender.status)) throw new InvalidTenderStatusException(tender.status, operation);
}

/** Reads every page (500 at a time) so results never silently ignore bids or evaluations beyond one page. */
async function fetchAll<T>(page: (skip: number) => Promise<T[]>): Promise<T[]> {
  const all: T[] = [];
  for (let skip = 0; ; skip += 500) {
    const chunk = await page(skip);
    all.push(...chunk);
    if (chunk.length < 500) return all;
  }
}
