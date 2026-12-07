import { Contract, type ContractStatus } from "@/entities/Contract";
import { ContractAmendment } from "@/entities/ContractAmendment";
import { ContractMilestone } from "@/entities/ContractMilestone";
import { ContractModifiedException, ContractNotFoundException, ContractRepositoryException, DuplicateContractException, MilestoneNotFoundException, PerformanceRecordNotFoundException } from "@/entities/exceptions";
import { SupplierPerformance } from "@/entities/SupplierPerformance";
import {
  normalizePaging,
  type ContractAmendmentRepositoryInterface,
  type ContractFilters,
  type ContractMilestoneRepositoryInterface,
  type ContractRepositoryInterface,
  type SupplierPerformanceRepositoryInterface,
} from "@/interfaces/repositories/ContractRepositoryInterfaces";

const c = (x: Contract) => Contract.restore(x.toProps());
const m = (x: ContractMilestone) => ContractMilestone.restore(x.toProps());
const a = (x: ContractAmendment) => ContractAmendment.restore(x.toProps());
const p = (x: SupplierPerformance) => SupplierPerformance.restore(x.toProps());

export class InMemoryContractRepository implements ContractRepositoryInterface {
  private readonly rows = new Map<string, Contract>();
  async create(contract: Contract) {
    if ([...this.rows.values()].some((r) => r.tenderId === contract.tenderId || r.awardId === contract.awardId)) throw new DuplicateContractException();
    if (this.rows.has(contract.contractId)) throw new ContractRepositoryException();
    this.rows.set(contract.contractId, c(contract));
    return c(contract);
  }
  async findById(id: string) { const r = this.rows.get(id); return r ? c(r) : null; }
  async findByTenderId(tenderId: string) { const r = [...this.rows.values()].find((x) => x.tenderId === tenderId); return r ? c(r) : null; }
  async findByAwardId(awardId: string) { const r = [...this.rows.values()].find((x) => x.awardId === awardId); return r ? c(r) : null; }
  async findAll(filters: ContractFilters = {}) {
    const { limit, skip } = normalizePaging(filters);
    const statuses: ContractStatus[] | null = filters.statuses && filters.statuses.length > 0 ? filters.statuses : filters.excludeDraft ? ["Active", "Completed", "Terminated", "Suspended"] : null;
    return [...this.rows.values()]
      .filter((x) => (statuses === null || statuses.includes(x.status)) && (filters.brokerId === undefined || x.brokerId === filters.brokerId) && (filters.supplierId === undefined || x.supplierId === filters.supplierId))
      .sort((x, y) => y.toProps().createdAt.getTime() - x.toProps().createdAt.getTime() || x.contractId.localeCompare(y.contractId))
      .slice(skip, skip + limit)
      .map(c);
  }
  async update(contract: Contract, condition: { expectedVersion: number }) {
    const stored = this.rows.get(contract.contractId);
    if (!stored) throw new ContractNotFoundException();
    if (stored.version !== condition.expectedVersion) throw new ContractModifiedException();
    // Like the Mongo repository: the award origin is immutable, so update() never rewrites it.
    const { awardId, evaluationReportId, bidId, tenderId, supplierId } = stored.toProps();
    const next = Contract.restore({ ...contract.toProps(), awardId, evaluationReportId, bidId, tenderId, supplierId });
    this.rows.set(contract.contractId, c(next));
    return c(next);
  }
}

export class InMemoryContractMilestoneRepository implements ContractMilestoneRepositoryInterface {
  private readonly rows = new Map<string, ContractMilestone>();
  async create(milestone: ContractMilestone) { this.rows.set(milestone.milestoneId, m(milestone)); return m(milestone); }
  async findById(id: string) { const r = this.rows.get(id); return r ? m(r) : null; }
  async findByContractId(contractId: string) {
    return [...this.rows.values()].filter((x) => x.contractId === contractId).sort((x, y) => x.dueDate.getTime() - y.dueDate.getTime() || x.milestoneId.localeCompare(y.milestoneId)).map(m);
  }
  async update(milestone: ContractMilestone, condition: { expectedVersion: number }) {
    const stored = this.rows.get(milestone.milestoneId);
    if (!stored) throw new MilestoneNotFoundException();
    if (stored.version !== condition.expectedVersion) throw new ContractModifiedException();
    this.rows.set(milestone.milestoneId, m(milestone));
    return m(milestone);
  }
  async findDueBetween(from: Date, to: Date, limit: number) {
    return [...this.rows.values()].filter((x) => x.status !== "Completed" && x.dueDate.getTime() >= from.getTime() && x.dueDate.getTime() < to.getTime()).sort((x, y) => x.dueDate.getTime() - y.dueDate.getTime() || x.milestoneId.localeCompare(y.milestoneId)).slice(0, limit).map(m);
  }
  async findOverdue(referenceDate: Date) {
    return [...this.rows.values()].filter((x) => x.status !== "Completed" && x.dueDate.getTime() < referenceDate.getTime()).sort((x, y) => x.dueDate.getTime() - y.dueDate.getTime() || x.milestoneId.localeCompare(y.milestoneId)).map(m);
  }
}

export class InMemoryContractAmendmentRepository implements ContractAmendmentRepositoryInterface {
  private readonly rows: ContractAmendment[] = [];
  async create(amendment: ContractAmendment) {
    if (this.rows.some((r) => r.contractId === amendment.contractId && r.sequence === amendment.sequence)) throw new ContractModifiedException();
    this.rows.push(a(amendment));
    return a(amendment);
  }
  async findByContractId(contractId: string) { return this.rows.filter((r) => r.contractId === contractId).sort((x, y) => x.sequence - y.sequence).map(a); }
}

export class InMemorySupplierPerformanceRepository implements SupplierPerformanceRepositoryInterface {
  private readonly rows = new Map<string, SupplierPerformance>();
  async create(record: SupplierPerformance) { this.rows.set(record.performanceId, p(record)); return p(record); }
  async findById(id: string) { const r = this.rows.get(id); return r ? p(r) : null; }
  private sorted(filter: (r: SupplierPerformance) => boolean) {
    return [...this.rows.values()].filter(filter).sort((x, y) => y.toProps().evaluationDate.getTime() - x.toProps().evaluationDate.getTime() || x.performanceId.localeCompare(y.performanceId)).map(p);
  }
  async findByContractId(contractId: string) { return this.sorted((r) => r.contractId === contractId); }
  async findBySupplierId(supplierId: string) { return this.sorted((r) => r.supplierId === supplierId); }
  async update(record: SupplierPerformance, condition: { expectedVersion: number }) {
    const stored = this.rows.get(record.performanceId);
    if (!stored) throw new PerformanceRecordNotFoundException();
    if (stored.version !== condition.expectedVersion) throw new ContractModifiedException();
    this.rows.set(record.performanceId, p(record));
    return p(record);
  }
}
