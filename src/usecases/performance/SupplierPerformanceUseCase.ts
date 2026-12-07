import { SupplierPerformance, type PerformanceChanges } from "@/entities/SupplierPerformance";
import { InvalidContractStatusException, PerformanceRecordNotFoundException, UnauthorizedAccessException } from "@/entities/exceptions";
import type { ContractRepositoryInterface, SupplierPerformanceRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { createContractAccess } from "@/usecases/contract/contractAccess";

/**
 * ODD: usecases.SupplierPerformanceUseCase.
 *
 * Performance records are HUMAN evaluations by the Administrator or the owning Broker (`contract:manage`), linked to a contract and its
 * supplier. This class has no dependency on the AI service or AI analyses, so an AI observation can never become a score. Once a
 * record is Completed it cannot change. Suppliers have no access to performance records (no documented supplier permission).
 */
export class SupplierPerformanceUseCase {
  private readonly access;
  constructor(
    authorization: AuthorizeUseCase,
    private readonly contracts: ContractRepositoryInterface,
    private readonly records: SupplierPerformanceRepositoryInterface,
    suppliers: SupplierRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
  ) {
    this.access = createContractAccess(authorization, contracts, suppliers);
  }

  async createRecord(input: { actingUserId: string; contractId: string; changes?: PerformanceChanges }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    if (contract.status === "Draft") throw new InvalidContractStatusException(contract.status, "record supplier performance");
    const record = SupplierPerformance.create({ performanceId: this.newId(), supplierId: contract.supplierId, contractId: contract.contractId, evaluatorId: who.userId, now: this.now(), changes: input.changes });
    return (await this.records.create(record)).toJSON();
  }

  async listForContract(input: { actingUserId: string; contractId: string }) {
    const who = await this.reader(input?.actingUserId);
    const contract = await this.access.load(input.contractId, who, "read");
    return { records: (await this.records.findByContractId(contract.contractId)).map((r) => r.toJSON()) };
  }

  async getRecord(input: { actingUserId: string; contractId: string; performanceId: string }) {
    const who = await this.reader(input?.actingUserId);
    const contract = await this.access.load(input.contractId, who, "read");
    return (await this.load(contract.contractId, input.performanceId)).toJSON();
  }

  async updateRecord(input: { actingUserId: string; contractId: string; performanceId: string; changes: PerformanceChanges }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    const record = await this.load(contract.contractId, input.performanceId);
    const expectedVersion = record.version;
    record.update(input.changes, who.userId, this.now());
    return (await this.records.update(record, { expectedVersion })).toJSON();
  }

  /** Completing fixes the record and computes the overall score from the four human scores. */
  async completeRecord(input: { actingUserId: string; contractId: string; performanceId: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    const record = await this.load(contract.contractId, input.performanceId);
    const expectedVersion = record.version;
    record.complete(who.userId, this.now());
    return (await this.records.update(record, { expectedVersion })).toJSON();
  }

  /** All records of one supplier, for Administrator, or for a Broker restricted to their own contracts. */
  async getSupplierHistory(input: { actingUserId: string; supplierId: string }) {
    const who = await this.reader(input?.actingUserId);
    if (typeof input.supplierId !== "string" || !/^\S{1,100}$/.test(input.supplierId)) throw new PerformanceRecordNotFoundException();
    const found = await this.records.findBySupplierId(input.supplierId);
    const own = new Map<string, boolean>();
    const visible = [];
    for (const r of found) {
      let ok = own.get(r.contractId);
      if (ok === undefined) {
        const c = await this.contracts.findById(r.contractId);
        ok = c !== null && (await this.access.mayRead(who, c));
        own.set(r.contractId, ok);
      }
      if (ok) visible.push(r.toJSON());
    }
    const completed = visible.filter((r) => r.status === "Completed" && typeof r.overallScore === "number");
    const average = completed.length === 0 ? null : Math.round((completed.reduce((s, r) => s + (r.overallScore as number), 0) / completed.length) * 100) / 100;
    return { records: visible, completedCount: completed.length, averageOverallScore: average };
  }

  private async reader(actingUserId: unknown) {
    const who = await this.access.caller(actingUserId, "contract:read");
    if (who.roleName === "Supplier") throw new UnauthorizedAccessException();
    return who;
  }

  private async load(contractId: string, performanceId: unknown): Promise<SupplierPerformance> {
    if (typeof performanceId !== "string" || !/^\S{1,100}$/.test(performanceId)) throw new PerformanceRecordNotFoundException();
    const record = await this.records.findById(performanceId);
    if (record === null || record.contractId !== contractId) throw new PerformanceRecordNotFoundException();
    return record;
  }
}
