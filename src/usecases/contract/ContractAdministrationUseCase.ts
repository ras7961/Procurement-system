import { noWorkflowEvents, type WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { Contract, type ContractAction, type ContractStatus, type AmendmentChanges, CONTRACT_STATUSES } from "@/entities/Contract";
import { ContractAmendment } from "@/entities/ContractAmendment";
import { ContractMilestone, type MilestoneAction } from "@/entities/ContractMilestone";
import {
  InvalidContractDataException,
  InvalidContractDateException,
  InvalidContractStatusException,
  InvalidMilestoneDataException,
  MilestoneNotFoundException,
  UnauthorizedAccessException,
} from "@/entities/exceptions";
import type {
  ContractAmendmentRepositoryInterface,
  ContractMilestoneRepositoryInterface,
  ContractRepositoryInterface,
} from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { createContractAccess } from "./contractAccess";

/**
 * ODD: usecases.ContractAdministrationUseCase (contracts, milestones, amendments, delivery/payment tracking, reporting).
 *
 * CREATION is NOT here (Stage 6D): a contract can only be created by CreateContractFromAwardUseCase, from an Approved award. This use case
 * has no create operation, and the contract entity requires the award origin, so there is no other way to make one.
 *
 * PAYMENT/DELIVERY: tracking only. A milestone carries a planned paymentAmount and a deliverable/verification workflow; no payment is
 * ever processed or recorded as paid. Milestone payment amounts must never exceed the contract amount in total.
 */
type Page = { limit?: number; skip?: number };
export interface ContractTermsInput {
  contractTitle: string;
  contractDescription: string;
  contractAmount: number;
  startDate: Date;
  endDate: Date;
  termsAndConditions: string;
}

export class ContractAdministrationUseCase {
  private readonly access;
  constructor(
    authorization: AuthorizeUseCase,
    private readonly contracts: ContractRepositoryInterface,
    private readonly milestones: ContractMilestoneRepositoryInterface,
    private readonly amendments: ContractAmendmentRepositoryInterface,
    suppliers: SupplierRepositoryInterface,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = generateId,
    /** Stage 7: told AFTER a contract status change committed. Never throws, never changes the result. */
    private readonly events: WorkflowEventRecorderInterface = noWorkflowEvents,
  ) {
    this.access = createContractAccess(authorization, contracts, suppliers);
  }

  // ───────────── contracts ─────────────

  async getContract(input: { actingUserId: string; contractId: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:read");
    return (await this.access.load(input.contractId, who, "read")).toJSON();
  }

  async listContracts(input: { actingUserId: string; status?: ContractStatus } & Page) {
    const who = await this.access.caller(input?.actingUserId, "contract:read");
    if (input.status !== undefined && !(CONTRACT_STATUSES as readonly string[]).includes(input.status)) throw new InvalidContractDataException([`status must be one of: ${CONTRACT_STATUSES.join(", ")}`]);
    const filters: Parameters<ContractRepositoryInterface["findAll"]>[0] = { statuses: input.status ? [input.status] : undefined, limit: input.limit, skip: input.skip };
    if (who.roleName === "Procurement Broker") filters.brokerId = who.userId;
    else if (who.roleName === "Supplier") {
      const supplier = await this.access.supplierIdOf(who);
      if (supplier === null) return { contracts: [] };
      filters.supplierId = supplier;
      filters.excludeDraft = true;
    }
    return { contracts: (await this.contracts.findAll(filters)).map((c) => c.toJSON()) };
  }

  /** Draft only; after activation, terms change solely through amendments. */
  async updateContract(input: { actingUserId: string; contractId: string; changes: Partial<ContractTermsInput> }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    const expectedVersion = contract.version;
    contract.updateDraft(input.changes, who.userId, this.now());
    return (await this.contracts.update(contract, { expectedVersion })).toJSON();
  }

  async changeStatus(input: { actingUserId: string; contractId: string; action: ContractAction; reason?: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    if (input.action === "complete") {
      const open = (await this.milestones.findByContractId(contract.contractId)).filter((m) => m.status !== "Completed");
      if (open.length > 0) throw new InvalidContractStatusException(contract.status, "complete a contract with unfinished milestones");
    }
    const expectedVersion = contract.version;
    contract.transition(input.action, who.userId, this.now(), input.reason);
    const updated = await this.contracts.update(contract, { expectedVersion });
    const type = ({ activate: "contract.activated", suspend: "contract.suspended", resume: "contract.resumed", terminate: "contract.terminated", complete: "contract.completed" } as const)[input.action];
    // Key = contract id + the version this change produced: each change is announced once, and a later suspend/resume is a different event.
    await this.events.record({ type, entityType: "contract", entityId: updated.contractId, references: { contractId: updated.contractId, tenderId: updated.tenderId }, actorUserId: who.userId, occurredAt: this.now(), discriminator: `v${updated.version}` });
    return updated.toJSON();
  }

  // ───────────── amendments ─────────────

  /** Records an amendment: previous values are kept in the amendment and in the contract history. Active or Suspended contracts only. */
  async recordAmendment(input: { actingUserId: string; contractId: string; reason: string; effectiveDate: Date; changes: AmendmentChanges }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    const now = this.now();
    const planned = await this.milestones.findByContractId(contract.contractId);
    const changes = input.changes ?? {};
    if (changes.contractAmount !== undefined && planned.reduce((s, m) => s + m.paymentAmount, 0) > changes.contractAmount) {
      throw new InvalidContractDataException(["the new contractAmount is lower than the planned milestone payments"]);
    }
    if (changes.endDate !== undefined && planned.some((m) => m.dueDate.getTime() > changes.endDate!.getTime())) {
      throw new InvalidContractDateException("the new endDate is before a milestone due date");
    }
    const expectedVersion = contract.version;
    const applied = contract.applyAmendment(changes, who.userId, now, input.reason);
    const amendment = ContractAmendment.record({
      amendmentId: this.newId(), contractId: contract.contractId, sequence: applied.sequence, reason: input.reason,
      effectiveDate: input.effectiveDate, changes: applied.changes, recordedBy: who.userId, recordedAt: now,
    });
    const saved = await this.contracts.update(contract, { expectedVersion }); // version guard first: a lost race changes nothing
    const recorded = await this.amendments.create(amendment);
    return { contract: saved.toJSON(), amendment: recorded.toJSON() };
  }

  async listAmendments(input: { actingUserId: string; contractId: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:read");
    const contract = await this.access.load(input.contractId, who, "read");
    return { amendments: (await this.amendments.findByContractId(contract.contractId)).map((a) => a.toJSON()) };
  }

  // ───────────── milestones ─────────────

  async createMilestone(input: { actingUserId: string; contractId: string; milestoneName: string; description: string; dueDate: Date; paymentAmount: number }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    this.assertOpenForPlanning(contract, "add a milestone");
    this.assertWithinPeriod(contract, input.dueDate);
    const existing = await this.milestones.findByContractId(contract.contractId);
    this.assertPaymentBudget(contract, existing.reduce((s, m) => s + m.paymentAmount, 0) + (input.paymentAmount ?? 0));
    const milestone = ContractMilestone.create({ milestoneId: this.newId(), contractId: contract.contractId, milestoneName: input.milestoneName, description: input.description, dueDate: input.dueDate, paymentAmount: input.paymentAmount, createdBy: who.userId, now: this.now() });
    return (await this.milestones.create(milestone)).toJSON(this.now());
  }

  async listMilestones(input: { actingUserId: string; contractId: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:read");
    const contract = await this.access.load(input.contractId, who, "read");
    const now = this.now();
    return { milestones: (await this.milestones.findByContractId(contract.contractId)).map((m) => m.toJSON(now)) };
  }

  async getMilestone(input: { actingUserId: string; contractId: string; milestoneId: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:read");
    const contract = await this.access.load(input.contractId, who, "read");
    return (await this.loadMilestone(contract, input.milestoneId)).toJSON(this.now());
  }

  async updateMilestone(input: { actingUserId: string; contractId: string; milestoneId: string; changes: { milestoneName?: string; description?: string; paymentAmount?: number; dueDate?: Date; reason?: string } }) {
    const who = await this.access.caller(input?.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, "manage");
    this.assertOpenForPlanning(contract, "change a milestone");
    const milestone = await this.loadMilestone(contract, input.milestoneId);
    const expectedVersion = milestone.version;
    const { dueDate, reason, ...details } = input.changes ?? {};
    const now = this.now();
    if (details.paymentAmount !== undefined) {
      const others = (await this.milestones.findByContractId(contract.contractId)).filter((m) => m.milestoneId !== milestone.milestoneId);
      this.assertPaymentBudget(contract, others.reduce((s, m) => s + m.paymentAmount, 0) + details.paymentAmount);
    }
    if (Object.keys(details).length > 0) milestone.updateDetails(details, who.userId, now);
    if (dueDate !== undefined) {
      this.assertWithinPeriod(contract, dueDate);
      milestone.assignDueDate(dueDate, who.userId, now, reason ?? "");
    }
    return (await this.milestones.update(milestone, { expectedVersion })).toJSON(now);
  }

  /** Delivery tracking: start, submit-deliverable, verify, approve, reject. Only while the contract is Active. */
  async progressMilestone(input: { actingUserId: string; contractId: string; milestoneId: string; action: MilestoneAction; notes?: string; evidenceReferences?: string[] }) {
    // The contracted Supplier reports its own delivery (start, submit-deliverable) with `contract:read`; the owning Broker or the
    // Administrator (`contract:manage`) records every step, including verify / approve / reject. No new permission is introduced.
    const reader = await this.access.caller(input?.actingUserId, "contract:read");
    const supplierStep = reader.roleName === "Supplier";
    if (supplierStep && input.action !== "start" && input.action !== "submit-deliverable") throw new UnauthorizedAccessException();
    const who = supplierStep ? reader : await this.access.caller(input.actingUserId, "contract:manage");
    const contract = await this.access.load(input.contractId, who, supplierStep ? "read" : "manage");
    if (contract.status !== "Active") throw new InvalidContractStatusException(contract.status, "progress a milestone");
    const milestone = await this.loadMilestone(contract, input.milestoneId);
    const expectedVersion = milestone.version;
    const now = this.now();
    milestone.progress(input.action, who.userId, now, { notes: input.notes, evidenceReferences: input.evidenceReferences });
    return (await this.milestones.update(milestone, { expectedVersion })).toJSON(now);
  }

  // ───────────── reporting ─────────────

  /** Overdue (not Completed, past due) milestones the caller may see. Suppliers see their own contracts' milestones only. */
  async getOverdueMilestones(input: { actingUserId: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:read");
    const now = this.now();
    const visible: ReturnType<ContractMilestone["toJSON"]>[] = [];
    const cache = new Map<string, boolean>();
    for (const milestone of await this.milestones.findOverdue(now)) {
      let ok = cache.get(milestone.contractId);
      if (ok === undefined) {
        const contract = await this.contracts.findById(milestone.contractId);
        ok = contract !== null && contract.status === "Active" && (await this.access.mayRead(who, contract));
        cache.set(milestone.contractId, ok);
      }
      if (ok) visible.push(milestone.toJSON(now));
    }
    return { milestones: visible };
  }

  async getContractSummary(input: { actingUserId: string; contractId: string }) {
    const who = await this.access.caller(input?.actingUserId, "contract:read");
    const contract = await this.access.load(input.contractId, who, "read");
    const now = this.now();
    const list = await this.milestones.findByContractId(contract.contractId);
    const byStatus: Record<string, number> = { Pending: 0, "In Progress": 0, Completed: 0, Rejected: 0 };
    for (const m of list) byStatus[m.status] = (byStatus[m.status] ?? 0) + 1;
    const sum = (f: (m: ContractMilestone) => boolean) => list.filter(f).reduce((s, m) => s + m.paymentAmount, 0);
    return {
      contract: contract.toJSON(),
      milestones: { total: list.length, byStatus, overdue: list.filter((m) => m.isOverdue(now)).length },
      // Planned amounts only; this system never records that anything was paid.
      plannedPayments: { total: sum(() => true), forCompletedMilestones: sum((m) => m.status === "Completed"), unallocated: contract.contractAmount - sum(() => true) },
      amendmentCount: contract.amendmentCount,
      generatedAt: now.toISOString(),
    };
  }

  // ───────────── helpers ─────────────

  private assertOpenForPlanning(contract: Contract, operation: string) {
    if (!["Draft", "Active", "Suspended"].includes(contract.status)) throw new InvalidContractStatusException(contract.status, operation);
  }

  private assertWithinPeriod(contract: Contract, dueDate: unknown) {
    if (!(dueDate instanceof Date) || Number.isNaN(dueDate.getTime())) throw new InvalidMilestoneDataException(["dueDate must be a valid date"]);
    if (dueDate.getTime() < contract.startDate.getTime() || dueDate.getTime() > contract.endDate.getTime()) throw new InvalidMilestoneDataException(["dueDate must lie within the contract period"]);
  }

  private assertPaymentBudget(contract: Contract, total: number) {
    if (total > contract.contractAmount) throw new InvalidMilestoneDataException(["the milestone payment amounts would exceed the contract amount"]);
  }

  private async loadMilestone(contract: Contract, milestoneId: unknown): Promise<ContractMilestone> {
    if (typeof milestoneId !== "string" || !/^\S{1,100}$/.test(milestoneId)) throw new MilestoneNotFoundException();
    const milestone = await this.milestones.findById(milestoneId);
    if (milestone === null || milestone.contractId !== contract.contractId) throw new MilestoneNotFoundException();
    return milestone;
  }
}
