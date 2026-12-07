import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { AppError } from "@/entities/exceptions/AppError";
import {
  AwardNotFoundException, DuplicateReevaluationException, ReevaluationNotAllowedException, TenderNotFoundException, UnauthorizedAccessException,
} from "@/entities/exceptions";
import { Reevaluation } from "@/entities/Reevaluation";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { completeReevaluationIfReportExists } from "./reevaluationRecovery";

/** What an audit line contains: who, which award, what happened. Never a supplier, a bid, a score or the justification text. */
export interface ReevaluationAuditEvent {
  event: "reevaluation_initiated" | "reevaluation_refused" | "reevaluation_repeated";
  actorId: string | null;
  awardId: string;
  tenderId?: string;
  round?: number;
  code?: string;
  reason?: string;
}

/**
 * Stage 6F: starts and lists REEVALUATIONS. A reevaluation re-opens the evaluation of a tender whose current award was RETURNED FOR
 * REEVALUATION by a human decision. It creates only a Reevaluation record; the committee then evaluates again (new evaluation records of
 * the next round) and submits a replacement report through the existing BidEvaluationUseCase. Nothing here awards, approves, rejects,
 * edits or deletes an award, a decision, a report or a score, and AI plays no part.
 *
 * INITIATE (permission `evaluation:manage`: only the Evaluation Committee holds it; a Broker or Administrator cannot). Order:
 *   1. authenticate, require the Evaluation Committee role, and an Active, conflict-free assignment on THE AWARD'S TENDER (anyone else
 *      sees "award not found": nothing is disclosed about awards of tenders they are not on);
 *   2. SAFE RETRY: a reevaluation that already exists for the award is returned unchanged (after finishing an interrupted completion);
 *   3. the award is ReturnedForReevaluation, with exactly one stored decision of that kind that matches the award (references, version);
 *   4. the tender exists and is Closed (a return does not award the tender);
 *   5. the award was built on the tender's CURRENT report (an award of an older report cannot start another round);
 *   6. no other reevaluation is open for the tender;
 *   7. create the Open reevaluation: round = current report version + 1, reason = the return decision's justification.
 * The caller supplies only the award id. Tender, report, round, reason and the decision are read from stored records.
 * Concurrent or repeated requests are settled by unique indexes (one per award, per (tender, round), one open per tender).
 *
 * LIST (permission `evaluation:read`): the reevaluations and the report versions of a tender. Administrator, the Broker who owns the tender
 * and counted committee members only; Suppliers are denied; sealed until the tender is Closed or Awarded.
 */
export class ReevaluationUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly awards: AwardRepositoryInterface,
    private readonly decisions: AwardDecisionRepositoryInterface,
    private readonly tenders: TenderRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly reevaluations: ReevaluationRepositoryInterface,
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    private readonly audit: (event: ReevaluationAuditEvent) => void = () => undefined,
    /** Stage 7: told when a reevaluation exists. Never throws, never changes the result. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {}

  async initiate(input: { actingUserId: string; awardId: string }): Promise<{ reevaluation: ReturnType<Reevaluation["toJSON"]>; created: boolean }> {
    const trace: { tenderId?: string } = {};
    const who = typeof input?.actingUserId === "string" && input.actingUserId !== "" ? input.actingUserId : null;
    const awardRef = typeof input?.awardId === "string" ? input.awardId.slice(0, 100) : "";
    try {
      const result = await this.#initiate(input, trace);
      // Also on a repeated request: the key is the reevaluation id, so this is idempotent and heals an announcement lost to a crash.
      if (who !== null) await this.events.record({ type: "reevaluation.initiated", entityType: "reevaluation", entityId: result.reevaluation.reevaluationId, references: { reevaluationId: result.reevaluation.reevaluationId, tenderId: result.reevaluation.tenderId, awardId: result.reevaluation.awardId }, actorUserId: who, occurredAt: this.now() });
      this.#emit({ event: result.created ? "reevaluation_initiated" : "reevaluation_repeated", actorId: who, awardId: awardRef, tenderId: trace.tenderId, round: result.reevaluation.round });
      return result;
    } catch (error) {
      const details = error instanceof AppError ? (error.details as { reason?: unknown } | undefined) : undefined;
      this.#emit({ event: "reevaluation_refused", actorId: who, awardId: awardRef, tenderId: trace.tenderId, code: error instanceof AppError ? error.code : "UNEXPECTED_ERROR", reason: typeof details?.reason === "string" ? details.reason : undefined });
      throw error;
    }
  }

  async #initiate(input: { actingUserId: string; awardId: string }, trace: { tenderId?: string }) {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "evaluation:manage" });
    if (granted.user.roleName !== "Evaluation Committee") throw new UnauthorizedAccessException();
    const actorId = granted.user.userId;
    if (typeof input.awardId !== "string" || !/^\S{1,100}$/.test(input.awardId)) throw new AwardNotFoundException();
    const award = await this.awards.findById(input.awardId);
    if (award === null) throw new AwardNotFoundException();
    const mine = await this.assignments.findByTenderAndEvaluator(award.tenderId, actorId);
    if (mine === null || !mine.isCounted) throw new AwardNotFoundException(); // not on this tender's committee: indistinguishable from "no such award"
    trace.tenderId = award.tenderId;

    await completeReevaluationIfReportExists(this.reevaluations, this.reports, award.tenderId, this.now());
    const existing = await this.reevaluations.findByAwardId(award.awardId);
    if (existing !== null) return { reevaluation: existing.toJSON(), created: false };

    if (award.status !== "ReturnedForReevaluation") throw new ReevaluationNotAllowedException("AWARD_NOT_RETURNED");
    const stored = await this.decisions.findByAwardId(award.awardId);
    if (stored.length !== 1) throw new ReevaluationNotAllowedException("DECISION_MISSING");
    const decision = stored[0]!;
    if (decision.decision !== "ReturnedForReevaluation" || decision.awardId !== award.awardId || decision.tenderId !== award.tenderId || decision.evaluationReportId !== award.evaluationReportId
      || decision.recommendedBidId !== award.recommendedBidId || decision.selectedSupplierId !== award.selectedSupplierId || decision.awardVersionAfter !== award.version) {
      throw new ReevaluationNotAllowedException("DECISION_INCONSISTENT");
    }
    const tender = await this.tenders.findById(award.tenderId);
    if (tender === null) throw new ReevaluationNotAllowedException("TENDER_MISSING");
    if (tender.status !== "Closed") throw new ReevaluationNotAllowedException("TENDER_NOT_CLOSED");
    const report = await this.reports.findByTenderId(tender.tenderId);
    if (report === null || report.reportId !== award.evaluationReportId) throw new ReevaluationNotAllowedException("AWARD_NOT_BASED_ON_CURRENT_REPORT");
    if ((await this.reevaluations.findOpenByTenderId(tender.tenderId)) !== null) throw new ReevaluationNotAllowedException("REEVALUATION_ALREADY_OPEN");

    const reevaluation = Reevaluation.open({
      reevaluationId: this.newId(), tenderId: tender.tenderId, round: report.version + 1, awardId: award.awardId, decisionId: decision.decisionId,
      previousReportId: report.reportId, reason: decision.justification, initiatedBy: actorId, now: this.now(),
    });
    try {
      return { reevaluation: (await this.reevaluations.create(reevaluation)).toJSON(), created: true };
    } catch (error) {
      if (!(error instanceof DuplicateReevaluationException)) throw error;
      const raced = await this.reevaluations.findByAwardId(award.awardId);
      if (raced !== null) return { reevaluation: raced.toJSON(), created: false }; // the same award, requested at the same moment
      throw new ReevaluationNotAllowedException("REEVALUATION_ALREADY_OPEN"); // another award of the tender won the race
    }
  }

  async list(input: { actingUserId: string; tenderId: string }) {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "evaluation:read" });
    const { roleName, userId } = granted.user;
    if (roleName !== "Administrator" && roleName !== "Procurement Broker" && roleName !== "Evaluation Committee") throw new UnauthorizedAccessException();
    if (typeof input.tenderId !== "string" || !/^\S{1,100}$/.test(input.tenderId)) throw new TenderNotFoundException();
    const tender = await this.tenders.findById(input.tenderId);
    if (tender === null) throw new TenderNotFoundException();
    const mayRead = roleName === "Administrator" || (roleName === "Procurement Broker" && tender.brokerId === userId)
      || (roleName === "Evaluation Committee" && (await this.assignments.findByTenderAndEvaluator(tender.tenderId, userId))?.isCounted === true);
    if (!mayRead || (tender.status !== "Closed" && tender.status !== "Awarded")) throw new TenderNotFoundException();
    const reports = await this.reports.findAllByTenderId(tender.tenderId);
    const current = reports.length === 0 ? null : reports[reports.length - 1]!.reportId;
    return {
      reevaluations: (await this.reevaluations.findByTenderId(tender.tenderId)).map((r) => r.toJSON()),
      reports: reports.map((r) => ({ reportId: r.reportId, version: r.version, supersedesReportId: r.supersedesReportId, reevaluationId: r.reevaluationId, current: r.reportId === current })),
    };
  }

  #emit(event: ReevaluationAuditEvent): void {
    try { this.audit(event); } catch { /* auditing must never change an outcome */ }
  }
}
