import { ContractModifiedException, ContractNotFoundException, ContractRepositoryException, DuplicateContractException, MilestoneNotFoundException, PerformanceRecordNotFoundException } from "@/entities/exceptions";
import type { Contract } from "@/entities/Contract";
import type { ContractAmendment } from "@/entities/ContractAmendment";
import type { ContractMilestone } from "@/entities/ContractMilestone";
import type { SupplierPerformance } from "@/entities/SupplierPerformance";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import {
  normalizePaging,
  type ContractAmendmentRepositoryInterface,
  type ContractFilters,
  type ContractMilestoneRepositoryInterface,
  type ContractRepositoryInterface,
  type SupplierPerformanceRepositoryInterface,
} from "@/interfaces/repositories/ContractRepositoryInterfaces";
import {
  toAmendment,
  toAmendmentDocument,
  toContract,
  toContractDocument,
  toMilestone,
  toMilestoneDocument,
  toPerformance,
  toPerformanceDocument,
  type AmendmentDocument,
  type ContractDocument,
  type MilestoneDocument,
  type PerformanceDocument,
} from "./contractDocumentMappers";
import { conditionalUpdate, createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";

export const CONTRACTS_COLLECTION = "contracts";
export const MILESTONES_COLLECTION = "contractMilestones";
export const AMENDMENTS_COLLECTION = "contractAmendments";
export const PERFORMANCE_COLLECTION = "supplierPerformance";
export const CONTRACT_TENDER_INDEX = "tenderId_unique";
export const CONTRACT_AWARD_INDEX = "awardId_unique";
export const CONTRACT_REFERENCE_INDEX = "contractReference_unique";
export const AMENDMENT_SEQUENCE_INDEX = "contractId_sequence_unique";

export class MongoContractRepository implements ContractRepositoryInterface {
  readonly #db: CollectionRunner<ContractDocument>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner(
      connection,
      options.collectionName ?? CONTRACTS_COLLECTION,
      [
        { key: { tenderId: 1 }, name: CONTRACT_TENDER_INDEX, unique: true },
        { key: { awardId: 1 }, name: CONTRACT_AWARD_INDEX, unique: true },
        { key: { contractReference: 1 }, name: CONTRACT_REFERENCE_INDEX, unique: true },
        { key: { brokerId: 1, createdAt: -1 }, name: "brokerId_createdAt" },
        { key: { supplierId: 1, createdAt: -1 }, name: "supplierId_createdAt" },
      ],
      (e) => (isDuplicateKeyOn(e, "tenderId", CONTRACT_TENDER_INDEX) || isDuplicateKeyOn(e, "awardId", CONTRACT_AWARD_INDEX) ? new DuplicateContractException({ cause: e }) : isDuplicateKeyOn(e, "contractReference", CONTRACT_REFERENCE_INDEX) || isDuplicateKeyOn(e, "_id", "_id_") ? new ContractRepositoryException({ cause: e, details: { reason: "duplicate contract id or reference" } }) : null),
    );
  }
  create(contract: Contract) {
    return this.#db.run(async (c) => {
      const doc = toContractDocument(contract);
      await c.insertOne(doc as never);
      return toContract(doc);
    });
  }
  findById(contractId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ _id: contractId } as never);
      return doc ? toContract(doc as unknown as ContractDocument) : null;
    });
  }
  findByTenderId(tenderId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ tenderId } as never);
      return doc ? toContract(doc as unknown as ContractDocument) : null;
    });
  }
  findByAwardId(awardId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ awardId } as never);
      return doc ? toContract(doc as unknown as ContractDocument) : null;
    });
  }
  findAll(filters: ContractFilters = {}) {
    const { limit, skip } = normalizePaging(filters);
    const filter: Record<string, unknown> = {};
    if (filters.statuses && filters.statuses.length > 0) filter.status = { $in: filters.statuses };
    else if (filters.excludeDraft) filter.status = { $in: ["Active", "Completed", "Terminated", "Suspended"] };
    if (filters.brokerId !== undefined) filter.brokerId = filters.brokerId;
    if (filters.supplierId !== undefined) filter.supplierId = filters.supplierId;
    return this.#db.run(async (c) => (await c.find(filter as never).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit).toArray()).map((d) => toContract(d as unknown as ContractDocument)));
  }
  update(contract: Contract, condition: { expectedVersion: number }) {
    return this.#db.run(async (c) => {
      // The award origin and the tender/supplier are immutable: they are never written by an update, whatever the entity holds.
      const { _id, awardId: _a, evaluationReportId: _r, bidId: _b, tenderId: _t, supplierId: _s, ...changes } = toContractDocument(contract);
      void [_a, _r, _b, _t, _s];
      return toContract((await conditionalUpdate(c, _id, condition.expectedVersion, changes, () => new ContractNotFoundException())) as unknown as ContractDocument);
    });
  }
}

export class MongoContractMilestoneRepository implements ContractMilestoneRepositoryInterface {
  readonly #db: CollectionRunner<MilestoneDocument>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner(connection, options.collectionName ?? MILESTONES_COLLECTION, [
      { key: { contractId: 1, dueDate: 1 }, name: "contractId_dueDate" },
      { key: { status: 1, dueDate: 1 }, name: "status_dueDate" },
    ]);
  }
  create(milestone: ContractMilestone) {
    return this.#db.run(async (c) => {
      const doc = toMilestoneDocument(milestone);
      await c.insertOne(doc as never);
      return toMilestone(doc);
    });
  }
  findById(milestoneId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ _id: milestoneId } as never);
      return doc ? toMilestone(doc as unknown as MilestoneDocument) : null;
    });
  }
  findByContractId(contractId: string) {
    return this.#db.run(async (c) => (await c.find({ contractId } as never).sort({ dueDate: 1, _id: 1 }).toArray()).map((d) => toMilestone(d as unknown as MilestoneDocument)));
  }
  update(milestone: ContractMilestone, condition: { expectedVersion: number }) {
    return this.#db.run(async (c) => {
      const { _id, ...changes } = toMilestoneDocument(milestone);
      return toMilestone((await conditionalUpdate(c, _id, condition.expectedVersion, changes, () => new MilestoneNotFoundException())) as unknown as MilestoneDocument);
    });
  }
  findDueBetween(from: Date, to: Date, limit: number) {
    const n = Math.min(Math.max(Math.trunc(limit), 1), 1000);
    return this.#db.run(async (c) => (await c.find({ status: { $in: ["Pending", "In Progress", "Rejected"] }, dueDate: { $gte: from, $lt: to } } as never).sort({ dueDate: 1, _id: 1 }).limit(n).toArray()).map((d) => toMilestone(d as unknown as MilestoneDocument)));
  }
  findOverdue(referenceDate: Date) {
    return this.#db.run(async (c) =>
      (await c.find({ status: { $in: ["Pending", "In Progress", "Rejected"] }, dueDate: { $lt: referenceDate } } as never).sort({ dueDate: 1, _id: 1 }).toArray()).map((d) => toMilestone(d as unknown as MilestoneDocument)),
    );
  }
}

export class MongoContractAmendmentRepository implements ContractAmendmentRepositoryInterface {
  readonly #db: CollectionRunner<AmendmentDocument>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner(
      connection,
      options.collectionName ?? AMENDMENTS_COLLECTION,
      [{ key: { contractId: 1, sequence: 1 }, name: AMENDMENT_SEQUENCE_INDEX, unique: true }],
      (e) => (isDuplicateKeyOn(e, "sequence", AMENDMENT_SEQUENCE_INDEX) ? new ContractModifiedException({ cause: e }) : null),
    );
  }
  create(amendment: ContractAmendment) {
    return this.#db.run(async (c) => {
      const doc = toAmendmentDocument(amendment);
      await c.insertOne(doc as never);
      return toAmendment(doc);
    });
  }
  findByContractId(contractId: string) {
    return this.#db.run(async (c) => (await c.find({ contractId } as never).sort({ sequence: 1 }).toArray()).map((d) => toAmendment(d as unknown as AmendmentDocument)));
  }
}

export class MongoSupplierPerformanceRepository implements SupplierPerformanceRepositoryInterface {
  readonly #db: CollectionRunner<PerformanceDocument>;
  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#db = createCollectionRunner(connection, options.collectionName ?? PERFORMANCE_COLLECTION, [
      { key: { contractId: 1, evaluationDate: -1 }, name: "contractId_evaluationDate" },
      { key: { supplierId: 1, evaluationDate: -1 }, name: "supplierId_evaluationDate" },
    ]);
  }
  create(record: SupplierPerformance) {
    return this.#db.run(async (c) => {
      const doc = toPerformanceDocument(record);
      await c.insertOne(doc as never);
      return toPerformance(doc);
    });
  }
  findById(performanceId: string) {
    return this.#db.run(async (c) => {
      const doc = await c.findOne({ _id: performanceId } as never);
      return doc ? toPerformance(doc as unknown as PerformanceDocument) : null;
    });
  }
  findByContractId(contractId: string) {
    return this.#db.run(async (c) => (await c.find({ contractId } as never).sort({ evaluationDate: -1, _id: 1 }).toArray()).map((d) => toPerformance(d as unknown as PerformanceDocument)));
  }
  findBySupplierId(supplierId: string) {
    return this.#db.run(async (c) => (await c.find({ supplierId } as never).sort({ evaluationDate: -1, _id: 1 }).toArray()).map((d) => toPerformance(d as unknown as PerformanceDocument)));
  }
  update(record: SupplierPerformance, condition: { expectedVersion: number }) {
    return this.#db.run(async (c) => {
      const { _id, ...changes } = toPerformanceDocument(record);
      return toPerformance((await conditionalUpdate(c, _id, condition.expectedVersion, changes, () => new PerformanceRecordNotFoundException())) as unknown as PerformanceDocument);
    });
  }
}
