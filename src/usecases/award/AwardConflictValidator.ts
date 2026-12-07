import type { Tender } from "@/entities/Tender";
import { AwardDecisionNotPermittedException, AwardInconsistentException } from "@/entities/exceptions";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { EvaluationRepositoryInterface } from "@/interfaces/repositories/EvaluationRepositoryInterface";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";
import { MAX_AFFILIATION_PAGE_SIZE, type SupplierAffiliationRepositoryInterface } from "@/interfaces/repositories/SupplierAffiliationRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";

const PAGE = 500;

/** The conflict checks that were applied, in order. Recorded in the audit trail so a decision shows WHAT was verified. */
export const CONFLICT_CHECKS = ["TENDER_BROKER", "REPORT_SUBMITTER", "COMMITTEE_ASSIGNMENT", "COMMITTEE_ASSIGNMENT_RECORDS", "EVALUATION_AUTHOR", "EVALUATION_SETUP", "BIDDER_ACCOUNT", "BIDDER_AFFILIATION"] as const;
export type ConflictCheck = (typeof CONFLICT_CHECKS)[number];

/**
 * THE one place where separation of duties and conflict of interest for award decisions are decided (Stage 6E). DecideAwardUseCase
 * calls it for approve, reject AND return: there is no other decision route. It runs against PERSISTED records for THIS tender only
 * and the actor is the authenticated session user (never a request value).
 *
 * The official is refused (AwardDecisionNotPermittedException, with a category only; no supplier, bid or person is named) when they are:
 *   TENDER_BROKER ........ the tender's broker.
 *   EVALUATION_PARTICIPANT  the submitter of ANY version of the tender's evaluation report (Stage 6F); ANY committee assignee (Active or Removed, with or without
 *                         a conflict declaration); the author of ANY evaluation of the tender.
 *   EVALUATION_SETUP_PARTICIPANT  the person who ASSIGNED a committee member (`assignedBy`), who REMOVED one (`removedBy`), or who last
 *                         configured the evaluation methodology (EvaluationSetup.updatedBy). Earlier configurators are NOT recorded by
 *                         Stage 3 (the setup is overwritten and keeps only the last updater): that is a documented limitation.
 *   BIDDER_AFFILIATED .... the user account of ANY supplier that submitted a bid on the tender (Supplier.userId), or a user with a
 *                         recorded SupplierAffiliation to one. The winner is not special: losing bidders count. WITHDRAWN bids count
 *                         too (policy: having bid at all is participation; withdrawing does not clean the conflict). The user's role
 *                         is irrelevant: a Broker or Administrator account that is a bidder's account or affiliate is excluded.
 * FAIL CLOSED: a missing report or setup, a bid whose supplier profile cannot be found, or ANY repository error means "cannot be
 * verified" and the decision is refused (errors propagate; nothing is assumed). It does NOT exclude people merely because of their
 * role, nor people who took part in OTHER tenders. Pagination (500 per page) is followed to the end.
 */
export class AwardConflictValidator {
  constructor(
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly setups: EvaluationSetupRepositoryInterface,
    private readonly evaluations: EvaluationRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly affiliations: SupplierAffiliationRepositoryInterface,
  ) {}

  /** Throws when `actorId` is conflicted for `tender`; otherwise returns the list of checks that were applied. */
  async assertNoConflict(actorId: string, tender: Tender): Promise<readonly ConflictCheck[]> {
    if (typeof actorId !== "string" || actorId === "") throw new AwardInconsistentException("the decision-maker cannot be identified");
    if (tender.brokerId === actorId) throw new AwardDecisionNotPermittedException("TENDER_BROKER");

    // Every report VERSION counts (Stage 6F): the submitter of a superseded report took part in the evaluation just as much.
    const allReports = await this.reports.findAllByTenderId(tender.tenderId);
    if (allReports.length === 0) throw new AwardInconsistentException("participation cannot be established: the tender has no evaluation report");
    if (allReports.some((r) => r.submittedBy === actorId)) throw new AwardDecisionNotPermittedException("EVALUATION_PARTICIPANT");

    const assignments = await this.assignments.findByTenderId(tender.tenderId);
    if (assignments.some((a) => a.evaluatorId === actorId)) throw new AwardDecisionNotPermittedException("EVALUATION_PARTICIPANT");
    if (assignments.some((a) => a.assignedBy === actorId || a.removedBy === actorId)) throw new AwardDecisionNotPermittedException("EVALUATION_SETUP_PARTICIPANT");

    for (let skip = 0; ; skip += PAGE) {
      const page = await this.evaluations.findByTenderId(tender.tenderId, { limit: PAGE, skip });
      if (page.some((e) => e.evaluatorId === actorId)) throw new AwardDecisionNotPermittedException("EVALUATION_PARTICIPANT");
      if (page.length < PAGE) break;
    }

    const setup = await this.setups.findByTenderId(tender.tenderId);
    if (setup === null) throw new AwardInconsistentException("participation cannot be established: the tender has no evaluation setup");
    if (setup.updatedBy === actorId) throw new AwardDecisionNotPermittedException("EVALUATION_SETUP_PARTICIPANT");

    const bidders = await this.bidderSupplierIds(tender.tenderId);
    for (const supplierId of bidders) {
      const supplier = await this.suppliers.findById(supplierId);
      if (supplier === null) throw new AwardInconsistentException("bidder affiliation cannot be verified");
      if (supplier.userId === actorId) throw new AwardDecisionNotPermittedException("BIDDER_AFFILIATED");
    }
    for (let skip = 0; ; skip += MAX_AFFILIATION_PAGE_SIZE) {
      const page = await this.affiliations.findByUserId(actorId, { limit: MAX_AFFILIATION_PAGE_SIZE, skip });
      if (page.some((a) => bidders.has(a.supplierId))) throw new AwardDecisionNotPermittedException("BIDDER_AFFILIATED");
      if (page.length < MAX_AFFILIATION_PAGE_SIZE) break;
    }
    return CONFLICT_CHECKS;
  }

  /** Every supplier that submitted ANY bid on the tender, whatever its status (withdrawn included). */
  private async bidderSupplierIds(tenderId: string): Promise<Set<string>> {
    const ids = new Set<string>();
    for (let skip = 0; ; skip += PAGE) {
      const page = await this.bids.findByTenderId(tenderId, { limit: PAGE, skip });
      for (const bid of page) ids.add(bid.supplierId);
      if (page.length < PAGE) break;
    }
    return ids;
  }
}
