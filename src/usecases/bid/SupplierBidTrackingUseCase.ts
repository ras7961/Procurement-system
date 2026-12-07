import type { Award } from "@/entities/Award";
import type { BidStatus } from "@/entities/Bid";
import type { Tender } from "@/entities/Tender";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { BidSubmissionUseCase } from "./BidSubmissionUseCase";
import type { BidDto } from "./dtos";

/** What a supplier may see about the tender of their OWN bid: public notice facts only. */
export interface TrackedTender { tenderId: string; title: string; category: string; status: string; publicationDate: string | null; submissionDeadline: string }
export interface BidStage { label: string; detail: string; canEdit: boolean }
export interface TrackedBid { bid: BidDto; tender: TrackedTender | null; stage: BidStage }
export interface TimelineEntry { label: string; at: string }

/**
 * Where a supplier's bid stands, in words. Pure: depends only on the bid status, the tender and (when the tender is Awarded) whether the
 * approved award names this supplier. It never says who else bid or who won, and never shows scores.
 */
export function describeBidStage(bidStatus: BidStatus, tender: Pick<Tender, "status" | "submissionDeadline"> | null, ownAward: "won" | "not-selected" | "unknown", now: Date): BidStage {
  if (bidStatus === "Withdrawn") return { label: "Withdrawn", detail: "You withdrew this bid. It is not part of the evaluation.", canEdit: false };
  if (tender === null) return { label: bidStatus, detail: "The tender record is not available.", canEdit: false };
  if (tender.status === "Cancelled") return { label: "Tender cancelled", detail: "The organisation cancelled this tender.", canEdit: false };
  if (tender.status === "Published") {
    const open = tender.submissionDeadline.getTime() > now.getTime();
    return open
      ? { label: "Open for changes", detail: "You can still edit or withdraw this bid until the deadline.", canEdit: bidStatus === "Submitted" }
      : { label: "Submission closed", detail: "The deadline has passed. The tender will be closed for evaluation.", canEdit: false };
  }
  if (tender.status === "Awarded") {
    if (ownAward === "won") return { label: "Awarded to you", detail: "Your bid was selected. The contract follows.", canEdit: false };
    if (ownAward === "not-selected") return { label: "Not selected", detail: "The tender was awarded to another bid.", canEdit: false };
    return { label: "Tender awarded", detail: "The tender has been awarded.", canEdit: false };
  }
  // Closed
  if (bidStatus === "Under Evaluation") return { label: "Under evaluation", detail: "The evaluation committee is reviewing the submitted bids.", canEdit: false };
  if (bidStatus === "Rejected") return { label: "Not accepted", detail: "Your bid was not accepted for evaluation.", canEdit: false };
  return { label: "Awaiting evaluation", detail: "The tender is closed. The evaluation has not started yet.", canEdit: false };
}

/**
 * Stage 18 — supplier bid tracking ("My bids"). Reads only through BidSubmissionUseCase (a supplier gets their own bids and nothing else) and
 * adds the public facts of each bid's tender plus a plain-language stage. Entry permission is `bid:submit`, which only Suppliers hold.
 */
export class SupplierBidTrackingUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly bids: BidSubmissionUseCase,
    private readonly tenders: TenderRepositoryInterface,
    private readonly awards: AwardRepositoryInterface,
    private readonly findSupplierId: (userId: string) => Promise<string | null>,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async listMyBids(input: { actingUserId: string; status?: BidStatus; limit?: number; skip?: number }): Promise<{ bids: TrackedBid[]; limit: number; skip: number }> {
    await this.authorization.execute({ userId: input?.actingUserId, permission: "bid:submit" });
    const page = await this.bids.listBids({ actingUserId: input.actingUserId, status: input.status, limit: input.limit, skip: input.skip });
    const supplierId = await this.findSupplierId(input.actingUserId);
    return { ...page, bids: await Promise.all(page.bids.map((bid) => this.track(bid, supplierId))) };
  }

  async getMyBid(input: { actingUserId: string; bidId: string }): Promise<TrackedBid & { timeline: TimelineEntry[] }> {
    await this.authorization.execute({ userId: input?.actingUserId, permission: "bid:submit" });
    const bid = await this.bids.getBid({ actingUserId: input.actingUserId, bidId: input.bidId }); // ownership is enforced here
    const tracked = await this.track(bid, await this.findSupplierId(input.actingUserId));
    const timeline: TimelineEntry[] = [{ label: "Bid submitted", at: bid.submissionDate }];
    if (tracked.tender?.publicationDate) timeline.push({ label: "Tender published", at: tracked.tender.publicationDate });
    if (tracked.tender) timeline.push({ label: "Submission deadline", at: tracked.tender.submissionDeadline });
    timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return { ...tracked, timeline };
  }

  private async track(bid: BidDto, supplierId: string | null): Promise<TrackedBid> {
    const tender = await this.tenders.findById(bid.tenderId);
    let own: "won" | "not-selected" | "unknown" = "unknown";
    if (tender?.status === "Awarded") {
      const award: Award | null = await this.awards.findByTenderId(tender.tenderId);
      if (award !== null && award.status === "Approved" && supplierId !== null) own = award.selectedSupplierId === supplierId ? "won" : "not-selected";
    }
    return {
      bid,
      tender: tender === null ? null : { tenderId: tender.tenderId, title: tender.title, category: tender.category, status: tender.status, publicationDate: tender.publicationDate?.toISOString() ?? null, submissionDeadline: tender.submissionDeadline.toISOString() },
      stage: describeBidStage(bid.status, tender, own, this.clock()),
    };
  }
}
