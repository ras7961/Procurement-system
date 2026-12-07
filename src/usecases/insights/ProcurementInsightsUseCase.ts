import { UnauthorizedAccessException } from "@/entities/exceptions";
import type { ContractMilestoneRepositoryInterface, ContractRepositoryInterface, SupplierPerformanceRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { BidSubmissionUseCase } from "@/usecases/bid/BidSubmissionUseCase";
import type { ContractAdministrationUseCase } from "@/usecases/contract/ContractAdministrationUseCase";
import type { TenderManagementUseCase } from "@/usecases/tender/TenderManagementUseCase";
import { assessContractRisk, type ContractRisk, type SupplierHistory } from "./delayRisk";
import { analysePrices, type PriceAnalysis } from "./priceAnalysis";

export const INSIGHTS_NOTICE = "These are indicators and estimates computed from the system's own records. They are not verified findings, they do not score or rank anyone, and every decision stays with the authorised people.";
const MAX_HISTORY_TENDERS = 100;
const MAX_CONTRACTS = 50;
const MAX_SUPPLIER_CONTRACTS = 20;
const asDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));

/**
 * Stage 18 — procurement intelligence (price) and contract delay risk. Advisory read models for Administrators and Procurement Brokers.
 * Access is inherited, not re-invented: the tender, its bids and the contracts are read through the same use cases (and so the same scope
 * and sealing rules) the caller already has: a Broker sees only their own tenders and contracts; bids stay sealed until the tender closes.
 * Supplier history is used as AGGREGATE numbers only (counts and an average score), never as another contract's details.
 */
/** Read-only filter: past tenders that were awarded. This module never writes a tender status. */
const HISTORY_STATUS = "Awarded" as const;

export class ProcurementInsightsUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly tenderUseCase: TenderManagementUseCase,
    private readonly bidUseCase: BidSubmissionUseCase,
    private readonly contractUseCase: ContractAdministrationUseCase,
    private readonly tenders: TenderRepositoryInterface,
    private readonly contracts: ContractRepositoryInterface,
    private readonly milestones: ContractMilestoneRepositoryInterface,
    private readonly performance: SupplierPerformanceRepositoryInterface,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async priceInsights(input: { actingUserId: string; tenderId: string }): Promise<{ tender: { tenderId: string; title: string; category: string; status: string; estimatedBudget: number }; analysis: PriceAnalysis; notice: string }> {
    await this.staff(input.actingUserId, "bid:read");
    const tender = await this.tenderUseCase.getTender({ actingUserId: input.actingUserId, tenderId: input.tenderId }); // broker scope enforced
    const list = await this.bidUseCase.listBids({ actingUserId: input.actingUserId, tenderId: tender.tenderId, limit: 100 }); // sealed until closed
    const eligible = list.bids.filter((b) => b.status !== "Withdrawn");
    const past = await this.tenders.findAll({ status: HISTORY_STATUS, category: tender.category, limit: MAX_HISTORY_TENDERS });
    const ratios: number[] = [];
    for (const t of past) {
      if (t.tenderId === tender.tenderId || !(t.estimatedBudget > 0)) continue;
      const contract = await this.contracts.findByTenderId(t.tenderId);
      if (contract !== null && contract.status !== "Draft") ratios.push(contract.toJSON().originalContractAmount / t.estimatedBudget);
    }
    return {
      tender: { tenderId: tender.tenderId, title: tender.title, category: tender.category, status: tender.status, estimatedBudget: tender.estimatedBudget },
      analysis: analysePrices({ estimatedBudget: tender.estimatedBudget, bids: eligible.map((b) => ({ bidId: b.bidId, amount: b.financialProposal })), historicalRatios: ratios }),
      notice: INSIGHTS_NOTICE,
    };
  }

  /** Delay risk for the caller's Active contracts, highest risk first. */
  async delayRisks(input: { actingUserId: string }): Promise<{ contracts: Array<{ contractId: string; contractReference: string; contractTitle: string; endDate: string; supplierId: string; risk: ContractRisk }>; notice: string }> {
    await this.staff(input.actingUserId, "contract:read");
    const { contracts } = await this.contractUseCase.listContracts({ actingUserId: input.actingUserId, status: "Active", limit: MAX_CONTRACTS });
    const now = this.clock();
    const historyCache = new Map<string, SupplierHistory>();
    const out = [];
    for (const c of contracts) {
      const { milestones } = await this.contractUseCase.listMilestones({ actingUserId: input.actingUserId, contractId: c.contractId });
      const history = historyCache.get(c.supplierId) ?? await this.history(c.supplierId);
      historyCache.set(c.supplierId, history);
      const risk = assessContractRisk({
        endDate: asDate(c.endDate), now, history,
        milestones: milestones.map((m) => ({ milestoneId: m.milestoneId, name: m.milestoneName, dueDate: asDate(m.dueDate), originalDueDate: asDate(m.originalDueDate), status: m.status, completionDate: m.completionDate ? asDate(m.completionDate) : null })),
      });
      out.push({ contractId: c.contractId, contractReference: c.contractReference, contractTitle: c.contractTitle, endDate: asDate(c.endDate).toISOString(), supplierId: c.supplierId, risk });
    }
    const rank = { High: 0, Medium: 1, Low: 2, "Insufficient data": 3 } as const;
    out.sort((a, b) => rank[a.risk.level] - rank[b.risk.level]);
    return { contracts: out, notice: INSIGHTS_NOTICE };
  }

  /** Aggregate history of a supplier's OTHER work: how many milestones were finished and how many of those after their due date, plus delivery scores. */
  private async history(supplierId: string): Promise<SupplierHistory> {
    const theirs = await this.contracts.findAll({ supplierId, excludeDraft: true, limit: MAX_SUPPLIER_CONTRACTS });
    let completed = 0, late = 0;
    for (const c of theirs) for (const m of await this.milestones.findByContractId(c.contractId)) {
      const p = m.toJSON(this.clock());
      if (p.status === "Completed" && p.completionDate) { completed += 1; if (asDate(p.completionDate).getTime() > asDate(p.dueDate).getTime()) late += 1; }
    }
    const scores = (await this.performance.findBySupplierId(supplierId)).map((r) => r.toJSON()).filter((r) => r.status === "Completed" && typeof r.deliveryScore === "number").map((r) => r.deliveryScore as number);
    return { completedMilestones: completed, lateMilestones: late, deliveryScores: scores };
  }

  private async staff(actingUserId: string, permission: "bid:read" | "contract:read") {
    const { user } = await this.authorization.execute({ userId: actingUserId, permission });
    if (user.roleName !== "Administrator" && user.roleName !== "Procurement Broker") throw new UnauthorizedAccessException();
  }
}
