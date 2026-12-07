import { EvaluationReport } from "@/entities/EvaluationReport";
import { EvaluationSetup } from "@/entities/EvaluationSetup";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";
import type { RankedBid } from "@/entities/EvaluationResults";
import { User } from "@/entities/User";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import { generateId } from "@/shared/utilities/uuid";
import { makeBid, makeSupplier, makeTender, TENDER_NOW } from "./fixtures";

export interface ScenarioRepos {
  users: UserRepositoryInterface;
  roles: RoleRepositoryInterface;
  tenders: TenderRepositoryInterface;
  bids: BidRepositoryInterface;
  suppliers: SupplierRepositoryInterface;
  reports: EvaluationReportRepositoryInterface;
  /** When present, an evaluation setup (as every real evaluated tender has) is stored for the tender. */
  setups?: EvaluationSetupRepositoryInterface;
}
export interface ScenarioOptions {
  tenderStatus?: "Published" | "Closed" | "Awarded";
  withReport?: boolean;
  /** "top" (default): the real top-ranked bid; "none": null; "rival": the unqualified bid; "foreign": a bid of ANOTHER tender; "ghost": no such bid */
  recommend?: "top" | "none" | "rival" | "foreign" | "ghost";
  bidWithdrawn?: boolean;
  supplierVerification?: "Pending" | "Verified" | "Rejected";
  supplierAccountStatus?: "Active" | "Inactive";
  noSupplierProfile?: boolean;
  rankingSupplierId?: string;
  rankingPatch?: Partial<RankedBid>;
  extraUnfinishedRow?: boolean;
  brokerId?: string;
  /** The committee member recorded as the report's submitter (default "member-1", not a real user). */
  submittedBy?: string;
  /** Who configured the evaluation methodology (default: the broker). `false` stores no setup at all. */
  setupBy?: string | false;
  /** Use an existing user (e.g. one that can log in) as the supplier's account instead of creating one. */
  supplierUserId?: string;
  /** Use an existing user as the account of the losing (rival) bidder instead of a new Supplier user. */
  rivalUserId?: string;
}

export async function addUser(repos: Pick<ScenarioRepos, "users" | "roles">, roleName: string, status: "Active" | "Inactive" = "Active") {
  const role = (await repos.roles.findByName(roleName as never))!;
  return repos.users.create(User.restore({ userId: generateId(), fullName: "T", email: `${generateId()}@example.com`, passwordHash: "x".repeat(60), roleId: role.roleId, status, createdAt: TENDER_NOW }));
}

/** A Closed tender with an evaluation report whose snapshot ranks the supplier's bid first (built directly; Stage 3's own tests cover how reports are produced). */
export async function buildAwardScenario(repos: ScenarioRepos, options: ScenarioOptions = {}) {
  const broker = options.brokerId ? { userId: options.brokerId } : await addUser(repos, "Procurement Broker");
  const supplierUser = options.supplierUserId ? { userId: options.supplierUserId } : await addUser(repos, "Supplier", options.supplierAccountStatus ?? "Active");
  const supplier = makeSupplier({ userId: supplierUser.userId });
  if (!options.noSupplierProfile) {
    await repos.suppliers.create(supplier);
    if (options.supplierVerification && options.supplierVerification !== "Pending") await repos.suppliers.updateVerificationStatus(supplier.supplierId, options.supplierVerification);
  }

  const tender = makeTender({ brokerId: broker.userId });
  tender.publish(TENDER_NOW);
  await repos.tenders.create(tender);
  if (repos.setups && options.setupBy !== false) {
    await repos.setups.save(EvaluationSetup.restore({ tenderId: tender.tenderId, procurementType: "Goods", method: "LowestEvaluatedPrice", minimumTechnicalScore: 60, technicalWeight: null, financialWeight: null, updatedBy: options.setupBy ?? broker.userId, updatedAt: TENDER_NOW }));
  }
  const bid = makeBid({ tenderId: tender.tenderId, supplierId: supplier.supplierId });
  if (options.bidWithdrawn) bid.withdraw();
  await repos.bids.create(bid);
  const rival = makeBid({ tenderId: tender.tenderId, supplierId: `rival-supplier-${tender.tenderId}` });
  await repos.bids.create(rival);
  // A real bid always has a registered supplier (its own account); conflict checks fail closed on a bid whose supplier cannot be found.
  if (!options.noSupplierProfile) await repos.suppliers.create(makeSupplier({ supplierId: rival.supplierId, userId: options.rivalUserId ?? (await addUser(repos, "Supplier")).userId }));
  const foreign = makeBid({ tenderId: `another-tender-${tender.tenderId}`, supplierId: `foreign-supplier-${tender.tenderId}` });
  await repos.bids.create(foreign);
  const status = options.tenderStatus ?? "Closed";
  if (status !== "Published") await repos.tenders.updateStatus(tender.tenderId, "Closed");
  if (status === "Awarded") await repos.tenders.updateStatus(tender.tenderId, "Awarded");

  const row = (b: { bidId: string }, supplierId: string, win: boolean): RankedBid => ({
    bidId: b.bidId, supplierId, evaluatedPrice: 240000, fullyEvaluated: true, evaluationsCompleted: 3, meanTechnicalScore: win ? 80 : 40, meanFinancialScore: null, meanTotalScore: null,
    compliant: win, qualified: win, rank: win ? 1 : null, tied: false,
  });
  const ranking = [{ ...row(bid, options.rankingSupplierId ?? supplier.supplierId, true), ...options.rankingPatch }, row(rival, `rival-supplier-${tender.tenderId}`, false)];
  if (options.extraUnfinishedRow) ranking.push({ ...row({ bidId: "late-bid" }, "late-supplier", false), fullyEvaluated: false, compliant: null, qualified: null });
  const recommended = { top: bid.bidId, none: null, rival: rival.bidId, foreign: foreign.bidId, ghost: "no-such-bid" }[options.recommend ?? "top"];
  if (options.withReport !== false) {
    await repos.reports.create(EvaluationReport.submit({ reportId: generateId(), tenderId: tender.tenderId, submittedBy: options.submittedBy ?? "member-1", submittedAt: TENDER_NOW, recommendedBidId: recommended, summary: "The committee recommends the top-ranked bid.", ranking }));
  }
  return { broker, supplier, supplierUser, tender, bid, rival, foreign, tenderId: tender.tenderId };
}
