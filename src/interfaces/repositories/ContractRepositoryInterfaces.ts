import type { Contract, ContractStatus } from "@/entities/Contract";
import type { ContractAmendment } from "@/entities/ContractAmendment";
import type { ContractMilestone } from "@/entities/ContractMilestone";
import type { SupplierPerformance } from "@/entities/SupplierPerformance";

/**
 * ODD: ContractRepositoryInterface, ContractMilestoneRepositoryInterface, SupplierPerformanceRepositoryInterface, plus the
 * amendment store the SRS implies. One file keeps the four contract-administration contracts together.
 *
 * Conditional writes: `update(x, { expectedVersion })` stores `x` ONLY if the stored record still has `expectedVersion`
 * (the version that was read before the change). Otherwise it writes nothing and throws ContractModifiedException; a missing record
 * throws ContractNotFoundException / MilestoneNotFoundException / PerformanceRecordNotFoundException. Concurrent changes therefore
 * never silently overwrite each other.
 */
export const DEFAULT_CONTRACT_PAGE_SIZE = 20;
export const MAX_CONTRACT_PAGE_SIZE = 100;

export interface ContractFilters {
  statuses?: ContractStatus[];
  /** Restrict to a broker's contracts. */
  brokerId?: string;
  /** Restrict to one supplier's contracts. */
  supplierId?: string;
  /** Skip Draft contracts (a Supplier never sees a contract that is not official yet). */
  excludeDraft?: boolean;
  limit?: number;
  skip?: number;
}

export function normalizePaging(input: { limit?: number; skip?: number } = {}): { limit: number; skip: number } {
  return {
    limit: Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_CONTRACT_PAGE_SIZE), 1), MAX_CONTRACT_PAGE_SIZE),
    skip: Math.max(Math.trunc(input.skip ?? 0), 0),
  };
}

export interface ContractRepositoryInterface {
  /** One contract per tender AND one per award: a second one throws DuplicateContractException (unique indexes, so concurrent creates cannot both succeed). The award origin is immutable: update() never changes it. */
  create(contract: Contract): Promise<Contract>;
  findById(contractId: string): Promise<Contract | null>;
  findByTenderId(tenderId: string): Promise<Contract | null>;
  findByAwardId(awardId: string): Promise<Contract | null>;
  /** Newest first. */
  findAll(filters?: ContractFilters): Promise<Contract[]>;
  update(contract: Contract, condition: { expectedVersion: number }): Promise<Contract>;
}

export interface ContractMilestoneRepositoryInterface {
  create(milestone: ContractMilestone): Promise<ContractMilestone>;
  findById(milestoneId: string): Promise<ContractMilestone | null>;
  /** Earliest due date first. */
  findByContractId(contractId: string): Promise<ContractMilestone[]>;
  update(milestone: ContractMilestone, condition: { expectedVersion: number }): Promise<ContractMilestone>;
  /** ODD findOverdue(referenceDate): milestones that are not Completed and are due before the reference date, earliest first. */
  findOverdue(referenceDate: Date): Promise<ContractMilestone[]>;
  /** Stage 7: not-Completed milestones due in [from, to), earliest first, at most `limit` (1..1000). Used only by the reminder scan. */
  findDueBetween(from: Date, to: Date, limit: number): Promise<ContractMilestone[]>;
}

export interface ContractAmendmentRepositoryInterface {
  /** (contractId, sequence) is unique; a clash throws ContractModifiedException. Amendments are never updated or deleted. */
  create(amendment: ContractAmendment): Promise<ContractAmendment>;
  /** Oldest first. */
  findByContractId(contractId: string): Promise<ContractAmendment[]>;
}

export interface SupplierPerformanceRepositoryInterface {
  create(record: SupplierPerformance): Promise<SupplierPerformance>;
  findById(performanceId: string): Promise<SupplierPerformance | null>;
  /** Newest first. */
  findByContractId(contractId: string): Promise<SupplierPerformance[]>;
  /** Newest first, Completed and In Progress. */
  findBySupplierId(supplierId: string): Promise<SupplierPerformance[]>;
  update(record: SupplierPerformance, condition: { expectedVersion: number }): Promise<SupplierPerformance>;
}
