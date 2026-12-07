import type { ComplianceReview, RowKind } from "@/entities/ComplianceReview";

/** Stage 18 (new interface). One review per bid row; saving again replaces the earlier review of that row. */
export interface ComplianceReviewRepositoryInterface {
  upsert(review: ComplianceReview): Promise<ComplianceReview>;
  findByBid(bidId: string): Promise<ComplianceReview[]>;
  find(bidId: string, kind: RowKind, index: number): Promise<ComplianceReview | null>;
}
