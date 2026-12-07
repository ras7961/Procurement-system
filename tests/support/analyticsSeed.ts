import { Award } from "@/entities/Award";
import type { BidStatus } from "@/entities/Bid";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { Contract } from "@/entities/Contract";
import { ContractMilestone } from "@/entities/ContractMilestone";
import { SupplierPerformance } from "@/entities/SupplierPerformance";
import type { TenderStatus } from "@/entities/Tender";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { MongoBidRepository } from "@/repositories/MongoBidRepository";
import { MongoCommitteeAssignmentRepository } from "@/repositories/MongoCommitteeAssignmentRepository";
import { MongoContractMilestoneRepository, MongoContractRepository, MongoSupplierPerformanceRepository } from "@/repositories/MongoContractRepositories";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { MongoSupplierRepository } from "@/repositories/MongoSupplierRepository";
import { MongoTenderRepository } from "@/repositories/MongoTenderRepository";
import { MongoUserRepository } from "@/repositories/MongoUserRepository";
import { generateId } from "@/shared/utilities/uuid";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { addUser, type ScenarioRepos } from "./awardScenario";
import { makeBid, makeSupplier, makeTender } from "./fixtures";

/** The fixed "now" of the analytics tests. */
export const ANALYTICS_NOW = new Date("2030-03-01T12:00:00.000Z");
const DAY = 86_400_000;
const d = (iso: string) => new Date(iso);

/**
 * REAL MongoDB data for the Stage 9 tests (the repositories are the real Mongo ones; nothing here is faked).
 * Expected numbers are written in the tests from this picture:
 *
 *  brokerA tenders: draftA (Jan 5) | openA Published (Jan 12; bids by S1,S2: SEALED) | closedA Closed (Jan 20; bids S1 Submitted, S2 Withdrawn)
 *                   | awardedA Awarded (Feb 10; bid S1 Accepted)
 *  brokerB tenders: closedB Closed (Jan 25; bid S2) | cancelledB Cancelled (Feb 1) | edgeB Draft created 2030-01-31T21:30Z (= Feb 1 00:30 in Addis Ababa)
 *  awards: closedA has TWO (older ReturnedForReevaluation, newer PendingApproval); awardedA Approved; closedB Rejected
 *  contracts: A1 Active (S1, brokerA) | A2 Completed (S1, brokerA) | A3 Draft (S1, brokerA) | B1 Suspended (S2, brokerB)
 *  milestones: A1: M1 Completed, M2 overdue, M3 due in 10 days, M4 due in 90 days | A3(Draft): M6 overdue | B1: M5 overdue
 *  performance: one Completed evaluation on A2 (S1), average of its four scores = 80
 *  committee: c1 counted on closedA | c2 declared a conflict on closedA | c3 no assignment
 *  suppliers: S1, S2 (with bids/contracts) and S3 (registered, no activity)
 */
export async function seedAnalytics(connection: MongoDBConnection) {
  const users = new MongoUserRepository(connection);
  const roles = new MongoRoleRepository(connection);
  const tenders = new MongoTenderRepository(connection);
  const bids = new MongoBidRepository(connection);
  const suppliers = new MongoSupplierRepository(connection);
  const awards = new MongoAwardRepository(connection);
  const assignments = new MongoCommitteeAssignmentRepository(connection);
  const contracts = new MongoContractRepository(connection);
  const milestones = new MongoContractMilestoneRepository(connection);
  const performance = new MongoSupplierPerformanceRepository(connection);
  await new SeedRolesUseCase(roles).execute();
  const repos = { users, roles } as unknown as ScenarioRepos;

  const admin = await addUser(repos, "Administrator");
  const brokerA = await addUser(repos, "Procurement Broker");
  const brokerB = await addUser(repos, "Procurement Broker");
  const c1 = await addUser(repos, "Evaluation Committee");
  const c2 = await addUser(repos, "Evaluation Committee");
  const c3 = await addUser(repos, "Evaluation Committee");
  const s1User = await addUser(repos, "Supplier");
  const s2User = await addUser(repos, "Supplier");
  const s3User = await addUser(repos, "Supplier");
  const mkSupplier = async (user: { userId: string }, name: string, registered: string) => {
    const s = makeSupplier({ userId: user.userId, companyName: name, registrationDate: d(registered) });
    await suppliers.create(s);
    return s;
  };
  const S1 = await mkSupplier(s1User, "Alpha Supplies PLC", "2030-01-02T08:00:00Z");
  const S2 = await mkSupplier(s2User, "Beta Works PLC", "2030-01-15T08:00:00Z");
  const S3 = await mkSupplier(s3User, "=Gamma Trading", "2030-02-20T08:00:00Z"); // a name that looks like a formula, to prove CSV protection
  await suppliers.updateVerificationStatus(S1.supplierId, "Verified");
  await suppliers.updateVerificationStatus(S2.supplierId, "Rejected");

  async function tender(brokerId: string, title: string, createdAt: string, status: TenderStatus) {
    const created = d(createdAt);
    const t = makeTender({ brokerId, title, createdAt: created, submissionDeadline: new Date(created.getTime() + 30 * DAY) });
    await tenders.create(t);
    if (status === "Draft") return t;
    await tenders.updateStatus(t.tenderId, "Published", { publicationDate: created });
    if (status === "Published") return t;
    if (status === "Cancelled") { await tenders.updateStatus(t.tenderId, "Cancelled"); return t; }
    await tenders.updateStatus(t.tenderId, "Closed");
    if (status === "Awarded") await tenders.updateStatus(t.tenderId, "Awarded");
    return t;
  }
  async function bid(t: { tenderId: string }, s: { supplierId: string }, at: string, status: BidStatus = "Submitted") {
    const b = makeBid({ tenderId: t.tenderId, supplierId: s.supplierId, submissionDate: d(at) });
    await bids.create(b);
    if (status === "Accepted" || status === "Rejected") await bids.updateStatus(b.bidId, "Under Evaluation");
    if (status !== "Submitted") await bids.updateStatus(b.bidId, status);
    return b;
  }
  const draftA = await tender(brokerA.userId, "Draft A", "2030-01-05T08:00:00Z", "Draft");
  const openA = await tender(brokerA.userId, "Open A", "2030-01-12T08:00:00Z", "Published");
  const closedA = await tender(brokerA.userId, "Closed A", "2030-01-20T08:00:00Z", "Closed");
  const awardedA = await tender(brokerA.userId, "Awarded A", "2030-02-10T08:00:00Z", "Awarded");
  const closedB = await tender(brokerB.userId, "Closed B", "2030-01-25T08:00:00Z", "Closed");
  const cancelledB = await tender(brokerB.userId, "Cancelled B", "2030-02-01T08:00:00Z", "Cancelled");
  const edgeB = await tender(brokerB.userId, "Edge B", "2030-01-31T21:30:00Z", "Draft");

  await bid(openA, S1, "2030-01-14T10:00:00Z");
  await bid(openA, S2, "2030-01-15T10:00:00Z");
  const bidClosedA1 = await bid(closedA, S1, "2030-01-22T10:00:00Z");
  await bid(closedA, S2, "2030-01-23T10:00:00Z", "Withdrawn");
  const bidAwardedA = await bid(awardedA, S1, "2030-02-12T10:00:00Z", "Accepted");
  const bidClosedB = await bid(closedB, S2, "2030-01-27T10:00:00Z");

  async function award(t: { tenderId: string }, b: { bidId: string }, s: { supplierId: string }, createdAt: string, status: "PendingApproval" | "Approved" | "Rejected" | "ReturnedForReevaluation") {
    const created = d(createdAt);
    await awards.create(Award.restore({ awardId: generateId(), tenderId: t.tenderId, evaluationReportId: generateId(), recommendedBidId: b.bidId, selectedSupplierId: s.supplierId, status, createdAt: created, createdBy: "broker", updatedAt: new Date(created.getTime() + DAY), version: 1 }));
  }
  await award(closedA, bidClosedA1, S1, "2030-01-26T08:00:00Z", "ReturnedForReevaluation");
  await award(closedA, bidClosedA1, S1, "2030-02-05T08:00:00Z", "PendingApproval");
  await award(awardedA, bidAwardedA, S1, "2030-02-12T08:00:00Z", "Approved");
  await award(closedB, bidClosedB, S2, "2030-01-29T08:00:00Z", "Rejected");

  async function contract(t: { tenderId: string }, b: { bidId: string }, s: { supplierId: string }, brokerId: string, reference: string, path: ("activate" | "suspend" | "complete")[], created: string, endInDays: number) {
    const c = Contract.create({ contractId: generateId(), tenderId: t.tenderId, supplierId: s.supplierId, awardId: generateId(), evaluationReportId: generateId(), bidId: b.bidId, brokerId, createdBy: brokerId, now: d(created), contractTitle: reference, contractDescription: "Goods", contractAmount: 100000, startDate: d("2030-02-01T00:00:00Z"), endDate: new Date(ANALYTICS_NOW.getTime() + endInDays * DAY), termsAndConditions: "Standard terms apply." });
    for (const step of path) c.transition(step, brokerId, d(created), step === "suspend" ? "Pending review" : undefined);
    await contracts.create(c);
    return c;
  }
  const A1 = await contract(closedA, bidClosedA1, S1, brokerA.userId, "Contract A1", ["activate"], "2030-02-15T08:00:00Z", 30);
  const A2 = await contract(awardedA, bidAwardedA, S1, brokerA.userId, "Contract A2", ["activate", "complete"], "2030-02-16T08:00:00Z", -5);
  const A3 = await contract(openA, bidClosedA1, S1, brokerA.userId, "Contract A3", [], "2030-02-17T08:00:00Z", 400);
  const B1 = await contract(closedB, bidClosedB, S2, brokerB.userId, "Contract B1", ["activate", "suspend"], "2030-02-18T08:00:00Z", 200);

  async function milestone(c: { contractId: string }, brokerId: string, name: string, due: Date, completed = false) {
    const m = ContractMilestone.create({ milestoneId: generateId(), contractId: c.contractId, milestoneName: name, description: "x", dueDate: due, paymentAmount: 10, createdBy: brokerId, now: d("2030-02-01T00:00:00Z") });
    if (completed) {
      m.progress("start", brokerId, d("2030-02-02T00:00:00Z"));
      m.progress("submit-deliverable", brokerId, d("2030-02-03T00:00:00Z"), { evidenceReferences: ["ref-1"] });
      m.progress("verify", brokerId, d("2030-02-04T00:00:00Z"), { notes: "ok" });
      m.progress("approve", brokerId, d("2030-02-05T00:00:00Z"));
    }
    await milestones.create(m);
  }
  await milestone(A1, brokerA.userId, "M1", d("2030-02-10T00:00:00Z"), true);
  await milestone(A1, brokerA.userId, "M2", d("2030-02-20T00:00:00Z"));
  await milestone(A1, brokerA.userId, "M3", new Date(ANALYTICS_NOW.getTime() + 10 * DAY));
  await milestone(A1, brokerA.userId, "M4", new Date(ANALYTICS_NOW.getTime() + 90 * DAY));
  await milestone(A3, brokerA.userId, "M6", d("2030-02-22T00:00:00Z"));
  await milestone(B1, brokerB.userId, "M5", d("2030-02-25T00:00:00Z"));

  const rec = SupplierPerformance.create({ performanceId: generateId(), supplierId: S1.supplierId, contractId: A2.contractId, evaluatorId: brokerA.userId, now: d("2030-02-20T00:00:00Z"), changes: { deliveryScore: 70, qualityScore: 80, complianceScore: 90, communicationScore: 80, comments: "Delivered on time with good quality." } });
  rec.complete(brokerA.userId, d("2030-02-21T00:00:00Z"));
  await performance.create(rec);

  const assign = async (tenderId: string, evaluator: { userId: string }, conflict: boolean) => {
    const a = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId, evaluatorId: evaluator.userId, assignedBy: admin.userId, now: d("2030-01-21T00:00:00Z") });
    a.declare(conflict, conflict ? "Related to a bidder" : "", d("2030-01-22T00:00:00Z"));
    await assignments.create(a);
  };
  await assign(closedA.tenderId, c1, false);
  await assign(closedA.tenderId, c2, true);

  return {
    repos: { users, roles, tenders, bids, suppliers, awards, assignments, contracts, milestones, performance },
    people: { admin, brokerA, brokerB, c1, c2, c3, s1User, s2User, s3User },
    suppliers: { S1, S2, S3 },
    tenders: { draftA, openA, closedA, awardedA, closedB, cancelledB, edgeB },
    contracts: { A1, A2, A3, B1 },
  };
}
export type AnalyticsSeed = Awaited<ReturnType<typeof seedAnalytics>>;
