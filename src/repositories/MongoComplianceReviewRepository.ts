import type { ComplianceReview, RowKind } from "@/entities/ComplianceReview";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { ComplianceReviewRepositoryInterface } from "@/interfaces/repositories/ComplianceReviewRepositoryInterface";
import { createCollectionRunner } from "./mongoCollectionRunner";

export const COMPLIANCE_REVIEWS_COLLECTION = "complianceReviews";
type Doc = ComplianceReview & { _id: string };
const key = (bidId: string, kind: RowKind, index: number) => `${bidId}|${kind}|${index}`;
const fromDoc = (doc: Doc): ComplianceReview => { const { _id, ...review } = doc; void _id; return review; };

/** repositories.MongoComplianceReviewRepository (Stage 18): `_id` is bidId|kind|index, so a row has at most one review. */
export class MongoComplianceReviewRepository implements ComplianceReviewRepositoryInterface {
  readonly #db;
  constructor(connection: MongoDBConnection, collectionName = COMPLIANCE_REVIEWS_COLLECTION) {
    this.#db = createCollectionRunner<Doc>(connection, collectionName, [{ key: { bidId: 1 }, name: "bidId" }], () => null);
  }
  upsert(review: ComplianceReview) {
    return this.#db.run(async (c) => { await c.replaceOne({ _id: key(review.bidId, review.kind, review.index) } as never, { _id: key(review.bidId, review.kind, review.index), ...review } as never, { upsert: true }); return review; });
  }
  findByBid(bidId: string) { return this.#db.run(async (c) => (await c.find({ bidId } as never).limit(1100).toArray()).map((d) => fromDoc(d as unknown as Doc))); }
  find(bidId: string, kind: RowKind, index: number) { return this.#db.run(async (c) => { const d = await c.findOne({ _id: key(bidId, kind, index) } as never); return d ? fromDoc(d as unknown as Doc) : null; }); }
}
