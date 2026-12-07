import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Award } from "@/entities/Award";
import { Bid } from "@/entities/Bid";
import { Supplier } from "@/entities/Supplier";
import { User } from "@/entities/User";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { BidSubmissionUseCase } from "@/usecases/bid/BidSubmissionUseCase";
import { SupplierBidTrackingUseCase, describeBidStage } from "@/usecases/bid/SupplierBidTrackingUseCase";
import { generateId } from "@/shared/utilities/uuid";
import { InMemoryAwardRepository } from "../support/InMemoryAwardRepository";
import { makeTender, TENDER_DEADLINE, TENDER_NOW } from "../support/fixtures";
import { createInMemoryBidApiWorld } from "../support/inMemoryBidApiWorld";

let world: Awaited<ReturnType<typeof createInMemoryBidApiWorld>>;
let tracking: SupplierBidTrackingUseCase;
const awards = new InMemoryAwardRepository();
let n = 0;
beforeAll(async () => {
  world = await createInMemoryBidApiWorld();
  const authorize = new AuthorizeUseCase(world.users, world.roles);
  const bidSubmission = new BidSubmissionUseCase(authorize, world.bids, world.tenders, world.suppliers, () => TENDER_NOW);
  tracking = new SupplierBidTrackingUseCase(authorize, bidSubmission, world.tenders, awards, async (uid) => (await world.suppliers.findByUserId(uid))?.supplierId ?? null, () => TENDER_NOW);
});
afterAll(() => world.dispose());

async function person(roleName: "Supplier" | "Procurement Broker") {
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email: `p${(n += 1)}@example.com`, passwordHash: await world.passwords.hash("correct horse battery"), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  if (roleName !== "Supplier") return { userId: user.userId, supplierId: "" };
  const s = await world.suppliers.create(Supplier.register({ supplierId: `s-${n}`, userId: user.userId, companyName: "Co", registrationNumber: `R-${n}`, email: "c@a.example", phoneNumber: "+251 11 123 4567", address: "Bole", registrationDate: TENDER_NOW }));
  return { userId: user.userId, supplierId: s.supplierId };
}
async function tenderWithBid(supplierId: string, prepare: (t: ReturnType<typeof makeTender>) => void = (t) => t.publish(TENDER_NOW)) {
  const tender = makeTender();
  prepare(tender);
  await world.tenders.create(tender);
  const bid = await world.bids.create(Bid.submit({ bidId: generateId(), tenderId: tender.tenderId, supplierId, technicalProposal: "Plan", financialProposal: 1000, submissionDate: TENDER_NOW }));
  return { tender, bid };
}

describe("describeBidStage", () => {
  const open = { status: "Published", submissionDeadline: TENDER_DEADLINE } as never;
  it("says what can still be done and never names a winner", () => {
    expect(describeBidStage("Submitted", open, "unknown", TENDER_NOW)).toMatchObject({ label: "Open for changes", canEdit: true });
    expect(describeBidStage("Submitted", open, "unknown", new Date(TENDER_DEADLINE.getTime() + 1))).toMatchObject({ label: "Submission closed", canEdit: false });
    expect(describeBidStage("Withdrawn", open, "unknown", TENDER_NOW).label).toBe("Withdrawn");
    expect(describeBidStage("Under Evaluation", { status: "Closed", submissionDeadline: TENDER_DEADLINE } as never, "unknown", TENDER_NOW).label).toBe("Under evaluation");
    const awarded = { status: "Awarded", submissionDeadline: TENDER_DEADLINE } as never;
    expect(describeBidStage("Accepted", awarded, "won", TENDER_NOW).label).toBe("Awarded to you");
    expect(JSON.stringify(describeBidStage("Accepted", awarded, "not-selected", TENDER_NOW))).not.toMatch(/winner|supplier id/i);
  });
});

describe("supplier bid tracking", () => {
  it("lists only the caller's bids (withdrawn ones too) with tender facts, and refuses other roles", async () => {
    const [mine, other, broker] = [await person("Supplier"), await person("Supplier"), await person("Procurement Broker")];
    const a = await tenderWithBid(mine.supplierId);
    const b = await tenderWithBid(mine.supplierId);
    await world.bids.updateStatus(b.bid.bidId, "Withdrawn");
    const foreign = await tenderWithBid(other.supplierId);
    const list = await tracking.listMyBids({ actingUserId: mine.userId });
    expect(list.bids.map((x) => x.bid.bidId).sort()).toEqual([a.bid.bidId, b.bid.bidId].sort());
    expect(list.bids.find((x) => x.bid.bidId === a.bid.bidId)?.tender).toMatchObject({ tenderId: a.tender.tenderId, title: "Supply of office furniture", status: "Published" });
    expect(list.bids.find((x) => x.bid.bidId === b.bid.bidId)?.stage.label).toBe("Withdrawn");
    expect(JSON.stringify(list)).not.toContain(foreign.bid.bidId);
    await expect(tracking.listMyBids({ actingUserId: broker.userId })).rejects.toThrow();
    await expect(tracking.getMyBid({ actingUserId: mine.userId, bidId: foreign.bid.bidId })).rejects.toThrow(/not found/i);
  });

  it("shows a timeline for one bid, and does not claim an outcome before the award is approved", async () => {
    const [winner, loser] = [await person("Supplier"), await person("Supplier")];
    const { tender, bid } = await tenderWithBid(winner.supplierId, (t) => { t.publish(TENDER_NOW); t.close(TENDER_DEADLINE); });
    const loserBid = await world.bids.create(Bid.submit({ bidId: generateId(), tenderId: tender.tenderId, supplierId: loser.supplierId, technicalProposal: "Plan", financialProposal: 900, submissionDate: TENDER_NOW }));
    const detail = await tracking.getMyBid({ actingUserId: winner.userId, bidId: bid.bidId });
    expect(detail.timeline.map((t) => t.label)).toEqual(expect.arrayContaining(["Bid submitted", "Submission deadline"]));
    expect(detail.stage.label).toBe("Awaiting evaluation");
    const award = Award.create({ awardId: generateId(), tenderId: tender.tenderId, evaluationReportId: "r", recommendedBidId: bid.bidId, selectedSupplierId: winner.supplierId, createdBy: "x", now: TENDER_NOW });
    await awards.create(award);
    await world.tenders.updateStatus(tender.tenderId, "Awarded");
    expect((await tracking.getMyBid({ actingUserId: winner.userId, bidId: bid.bidId })).stage.label).toBe("Tender awarded"); // award not Approved yet
    expect((await tracking.getMyBid({ actingUserId: loser.userId, bidId: loserBid.bidId })).stage.label).toBe("Tender awarded");
  });
});
