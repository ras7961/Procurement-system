import { ProcurementRequest, type ProcurementRequestProps } from "@/entities/ProcurementRequest";
import { ProcurementRequestModifiedException, ProcurementRequestNotFoundException, ProcurementRequestRepositoryException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { normalizeRequestPaging, type ProcurementRequestFilters, type ProcurementRequestRepositoryInterface } from "@/interfaces/repositories/ProcurementRequestRepositoryInterface";
import { createCollectionRunner } from "./mongoCollectionRunner";

export const PROCUREMENT_REQUESTS_COLLECTION = "procurementRequests";
type Doc = Omit<ProcurementRequestProps, "requestId"> & { _id: string };

const toDoc = (r: ProcurementRequest): Doc => { const { requestId, ...rest } = r.toProps(); return { _id: requestId, ...rest }; };
const fromDoc = (d: Doc): ProcurementRequest => { const { _id, ...rest } = d; return ProcurementRequest.restore({ requestId: _id, ...rest }); };

/** repositories.MongoProcurementRequestRepository (Stage 18): `_id` is the requestId; updates are conditional on `version`. */
export class MongoProcurementRequestRepository implements ProcurementRequestRepositoryInterface {
  readonly #db;
  constructor(connection: MongoDBConnection, collectionName = PROCUREMENT_REQUESTS_COLLECTION) {
    this.#db = createCollectionRunner<Doc>(connection, collectionName, [
      { key: { createdAt: -1 }, name: "createdAt" },
      { key: { brokerId: 1, status: 1 }, name: "brokerId_status" },
    ], (error) => ((error as { code?: unknown } | null)?.code === 11000 ? new ProcurementRequestRepositoryException({ cause: error, details: { reason: "duplicate requestId" } }) : null));
  }
  create(request: ProcurementRequest) { return this.#db.run(async (c) => { const d = toDoc(request); await c.insertOne(d as never); return fromDoc(d); }); }
  findById(requestId: string) { return this.#db.run(async (c) => { const d = await c.findOne({ _id: requestId } as never); return d ? fromDoc(d as unknown as Doc) : null; }); }
  findAll(filters?: ProcurementRequestFilters) {
    const { limit, skip } = normalizeRequestPaging(filters);
    const q: Record<string, unknown> = {};
    if (filters?.status !== undefined) q.status = Array.isArray(filters.status) ? { $in: filters.status } : filters.status;
    if (typeof filters?.brokerId === "string") q.brokerId = filters.brokerId;
    if (typeof filters?.requestedBy === "string") q.requestedBy = filters.requestedBy;
    return this.#db.run(async (c) => (await c.find(q as never).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit).toArray()).map((d) => fromDoc(d as unknown as Doc)));
  }
  update(request: ProcurementRequest, condition: { expectedVersion: number }) {
    return this.#db.run(async (c) => {
      const { _id, ...changes } = toDoc(request);
      const updated = await c.findOneAndUpdate({ _id, version: condition.expectedVersion } as never, { $set: changes } as never, { returnDocument: "after" });
      if (updated) return fromDoc(updated as unknown as Doc);
      if (!(await c.findOne({ _id } as never))) throw new ProcurementRequestNotFoundException();
      throw new ProcurementRequestModifiedException();
    });
  }
}
