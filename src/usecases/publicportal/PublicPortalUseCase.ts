import { TenderNotFoundException } from "@/entities/exceptions";
import type { Tender, TenderStatus } from "@/entities/Tender";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { ContractRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";

/**
 * Stage 18 — public procurement transparency portal. NO sign-in: everything this class returns is public.
 *
 * What is public (an explicit allow-list; each DTO below is built field by field, never by spreading an entity):
 *   tenders that are Published, Closed or Awarded: title, category, description, requirements, evaluation criteria, status, publication date, deadline;
 *   for an Awarded tender whose award is APPROVED: the award date, the winning company's registered name and the contract amount;
 *   aggregate statistics.
 * What is never public: Drafts and Cancelled tenders, estimated budgets, broker or user ids, any bid (amounts, proposals, counts per tender),
 *   other suppliers, evaluations, scores, committee members, AI analyses, documents and attachments, contract terms, audit data.
 */
export const PUBLIC_STATUSES = ["Published", "Closed", "Awarded"] as const satisfies readonly TenderStatus[];
export type PublicStatus = (typeof PUBLIC_STATUSES)[number];
export const PUBLIC_PAGE_DEFAULT = 20;
export const PUBLIC_PAGE_MAX = 50;
export const STATS_MAX_TENDERS = 2000;
const PAGE = 100;

export interface PublicAward { awardedOn: string; supplierName: string; contractAmount: number | null }
export interface PublicTender {
  tenderId: string; title: string; category: string; description: string; status: PublicStatus;
  requirements: string[]; evaluationCriteria: string[]; publicationDate: string | null; submissionDeadline: string; award: PublicAward | null;
}
export interface PublicStatistics {
  generatedAt: string; basedOnTenders: number; truncated: boolean;
  tendersByStatus: Record<PublicStatus, number>;
  tendersByCategory: Array<{ category: string; count: number }>;
  publishedPerMonth: Array<{ month: string; count: number }>;
  awardedContracts: { count: number; totalAmount: number };
}

const isPublic = (t: Tender): boolean => (PUBLIC_STATUSES as readonly string[]).includes(t.status);

export class PublicPortalUseCase {
  constructor(
    private readonly tenders: TenderRepositoryInterface,
    private readonly awards: AwardRepositoryInterface,
    private readonly contracts: ContractRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async listTenders(input: { status?: unknown; category?: unknown; limit?: unknown; skip?: unknown } = {}): Promise<{ tenders: PublicTender[]; limit: number; skip: number }> {
    const status = (PUBLIC_STATUSES as readonly unknown[]).includes(input.status) ? (input.status as PublicStatus) : undefined;
    const limit = Math.min(Math.max(Math.trunc(Number(input.limit)) || PUBLIC_PAGE_DEFAULT, 1), PUBLIC_PAGE_MAX);
    const skip = Math.max(Math.trunc(Number(input.skip)) || 0, 0);
    const category = typeof input.category === "string" && input.category.trim() !== "" && input.category.length <= 100 ? input.category.trim() : undefined;
    const found = await this.tenders.findAll({ status: status ?? [...PUBLIC_STATUSES], category, limit, skip });
    return { tenders: await Promise.all(found.filter(isPublic).map((t) => this.toPublic(t))), limit, skip };
  }

  /** A tender that is not public (Draft, Cancelled, unknown) is reported as not found, exactly like one that does not exist. */
  async getTender(tenderId: unknown): Promise<PublicTender> {
    const tender = typeof tenderId === "string" && /^\S{1,100}$/.test(tenderId) ? await this.tenders.findById(tenderId) : null;
    if (tender === null || !isPublic(tender)) throw new TenderNotFoundException();
    return this.toPublic(tender);
  }

  async statistics(): Promise<PublicStatistics> {
    const rows: Tender[] = [];
    for (let skip = 0; rows.length < STATS_MAX_TENDERS; skip += PAGE) {
      const page = await this.tenders.findAll({ status: [...PUBLIC_STATUSES], limit: PAGE, skip });
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    const tenders = rows.slice(0, STATS_MAX_TENDERS).filter(isPublic);
    const byStatus: Record<PublicStatus, number> = { Published: 0, Closed: 0, Awarded: 0 };
    const byCategory = new Map<string, number>();
    const byMonth = new Map<string, number>();
    let count = 0, total = 0;
    for (const t of tenders) {
      byStatus[t.status as PublicStatus] += 1;
      byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + 1);
      if (t.publicationDate) { const m = t.publicationDate.toISOString().slice(0, 7); byMonth.set(m, (byMonth.get(m) ?? 0) + 1); }
      if (t.status === "Awarded") {
        const c = await this.contracts.findByTenderId(t.tenderId);
        if (c !== null && c.status !== "Draft") { count += 1; total += c.toJSON().originalContractAmount; }
      }
    }
    return {
      generatedAt: this.clock().toISOString(), basedOnTenders: tenders.length, truncated: rows.length >= STATS_MAX_TENDERS,
      tendersByStatus: byStatus,
      tendersByCategory: [...byCategory].map(([category, n]) => ({ category, count: n })).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)).slice(0, 20),
      publishedPerMonth: [...byMonth].map(([month, n]) => ({ month, count: n })).sort((a, b) => a.month.localeCompare(b.month)).slice(-12),
      awardedContracts: { count, totalAmount: total },
    };
  }

  private async toPublic(t: Tender): Promise<PublicTender> {
    return {
      tenderId: t.tenderId, title: t.title, category: t.category, description: t.description, status: t.status as PublicStatus,
      requirements: [...t.requirements], evaluationCriteria: [...t.evaluationCriteria],
      publicationDate: t.publicationDate?.toISOString() ?? null, submissionDeadline: t.submissionDeadline.toISOString(),
      award: t.status === "Awarded" ? await this.publicAward(t.tenderId) : null,
    };
  }

  private async publicAward(tenderId: string): Promise<PublicAward | null> {
    const award = await this.awards.findByTenderId(tenderId);
    if (award === null || award.status !== "Approved") return null;
    const supplier = await this.suppliers.findById(award.selectedSupplierId);
    if (supplier === null) return null;
    const contract = await this.contracts.findByTenderId(tenderId);
    return { awardedOn: new Date(award.toJSON().updatedAt).toISOString(), supplierName: supplier.companyName, contractAmount: contract !== null && contract.status !== "Draft" ? contract.toJSON().originalContractAmount : null };
  }
}
