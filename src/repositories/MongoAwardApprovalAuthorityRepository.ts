import type { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { AwardAuthorityModifiedException, AwardAuthorityNotFoundException, AwardAuthorityRepositoryException, DuplicateAwardAuthorityException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { normalizeAuthorityPaging, type AwardApprovalAuthorityRepositoryInterface, type AwardAuthorityFilters } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import { toAwardAuthority, toAwardAuthorityDocument, type AwardAuthorityDocument } from "./awardAuthorityDocumentMapper";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const AWARD_AUTHORITIES_COLLECTION = "awardApprovalAuthorities";
export const AWARD_AUTHORITY_ACTIVE_INDEX = "activeKey_unique";

/** MongoDB implementation of AwardApprovalAuthorityRepositoryInterface, on the shared connection. */
export class MongoAwardApprovalAuthorityRepository implements AwardApprovalAuthorityRepositoryInterface {
  readonly #db: CollectionRunner<AwardAuthorityDocument>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner(
      connection,
      options.collectionName ?? AWARD_AUTHORITIES_COLLECTION,
      [
        { key: { activeKey: 1 }, name: AWARD_AUTHORITY_ACTIVE_INDEX, unique: true, partialFilterExpression: { activeKey: { $type: "string" } } },
        { key: { userId: 1, tenderId: 1 }, name: "userId_tenderId" },
        { key: { tenderId: 1, assignedAt: -1 }, name: "tenderId_assignedAt" },
      ],
      (e) =>
        isDuplicateKeyOn(e, "activeKey", AWARD_AUTHORITY_ACTIVE_INDEX) ? new DuplicateAwardAuthorityException({ cause: e })
        : isDuplicateKeyOn(e, "_id", "_id_") ? new AwardAuthorityRepositoryException({ cause: e, details: { reason: "duplicate authority id" } })
        : null,
    );
  }
  create(authority: AwardApprovalAuthority) {
    return this.#db.run(async (c) => {
      const doc = toAwardAuthorityDocument(authority);
      await c.insertOne(doc as never);
      return toAwardAuthority(doc);
    });
  }
  findById(authorityId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ _id: authorityId } as never);
      return doc ? toAwardAuthority(doc as unknown as AwardAuthorityDocument) : null;
    });
  }
  findActiveByUserAndTender(userId: string, tenderId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ activeKey: `${userId}|${tenderId}` } as never);
      return doc ? toAwardAuthority(doc as unknown as AwardAuthorityDocument) : null;
    });
  }
  findAll(filters: AwardAuthorityFilters = {}) {
    const { limit, skip } = normalizeAuthorityPaging(filters);
    const filter: Record<string, unknown> = {};
    if (filters.userId !== undefined) filter.userId = filters.userId;
    if (filters.tenderId !== undefined) filter.tenderId = filters.tenderId;
    if (filters.status !== undefined) filter.status = filters.status;
    return this.#db.run(async (c) => (await c.find(filter as never).sort({ assignedAt: -1, _id: 1 }).skip(skip).limit(limit).toArray()).map((d) => toAwardAuthority(d as unknown as AwardAuthorityDocument)));
  }
  revoke(authority: AwardApprovalAuthority, condition: { expectedVersion: number }) {
    return this.#db.run(async (c) => {
      const { _id, ...changes } = toAwardAuthorityDocument(authority);
      const updated = await c.findOneAndUpdate({ _id, version: condition.expectedVersion } as never, { $set: changes } as never, { returnDocument: "after" });
      if (updated) return toAwardAuthority(updated as unknown as AwardAuthorityDocument);
      if (!(await c.findOne({ _id } as never))) throw new AwardAuthorityNotFoundException();
      throw new AwardAuthorityModifiedException();
    });
  }
}
