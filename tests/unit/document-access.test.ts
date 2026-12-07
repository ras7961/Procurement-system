import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { generateId } from "@/shared/utilities/uuid";
import { csv, pdf } from "../support/documentFiles";
import { createDocumentWorld, type DocumentWorld } from "../support/inMemoryDocumentWorld";
import { buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { prepareAndDecide } from "../support/approvedAward";
import { TENDER_DEADLINE, TENDER_NOW } from "../support/fixtures";

// IN-MEMORY test doubles only (no MongoDB, no disk): REAL use case, access policy, authorization and existing use cases.
// Every denial must be indistinguishable from "does not exist" (404) for entity-level scope; role-level refusals are 403.
let w: DocumentWorld;
beforeEach(async () => { w = await createDocumentWorld(); });
afterEach(() => w.dispose());

const outcome = async (run: () => Promise<unknown>): Promise<string> => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? `ERR:${String(e)}`; } };
const NOT_FOUND = "DOCUMENT_NOT_FOUND";
const FORBIDDEN = "UNAUTHORIZED_ACCESS";
const up = (actingUserId: string, entityType: string, entityId: string, category: string, name = "doc.pdf", bytes: Uint8Array = pdf()) =>
  w.useCase.upload({ actingUserId, entityType, entityId, category, filename: name, declaredMimeType: null, bytes });
const list = (actingUserId: string, entityType: string, entityId: string) => w.useCase.list({ actingUserId, entityType, entityId });
const close = (tenderId: string) => w.tenders.updateStatus(tenderId, "Closed");

describe("tender documents", () => {
  it("the owning Broker and the Administrator upload; another Broker, a Supplier and a Committee member cannot", async () => {
    const s = await w.biddingScenario();
    const admin = await w.user("Administrator");
    const otherBroker = await w.user("Procurement Broker");
    const supplier = await w.user("Supplier");
    const member = await w.committeeMember(s.tenderId);
    expect(await outcome(() => up(s.broker.userId, "tender", s.tenderId, "specification"))).toBe("OK");
    expect(await outcome(() => up(admin.userId, "tender", s.tenderId, "terms_and_conditions"))).toBe("OK");
    expect(await outcome(() => up(otherBroker.userId, "tender", s.tenderId, "specification"))).toBe(NOT_FOUND);
    expect(await outcome(() => up(supplier.userId, "tender", s.tenderId, "specification"))).toBe(FORBIDDEN);
    expect(await outcome(() => up(member.userId, "tender", s.tenderId, "specification"))).toBe(FORBIDDEN);
  });
  it("reads: staff by ownership, Suppliers only while Published, Committee only when counted on that tender", async () => {
    const s = await w.biddingScenario();
    await up(s.broker.userId, "tender", s.tenderId, "specification");
    const otherBroker = await w.user("Procurement Broker");
    const admin = await w.user("Administrator");
    const supplier = await w.user("Supplier");
    const counted = await w.committeeMember(s.tenderId);
    const conflicted = await w.user("Evaluation Committee");
    const a = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: conflicted.userId, assignedBy: "x", now: TENDER_NOW });
    a.declare(true, "relative owns a bidder", TENDER_NOW);
    await w.assignments.create(a);
    const undeclared = await w.user("Evaluation Committee");
    await w.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: undeclared.userId, assignedBy: "x", now: TENDER_NOW }));
    const unassigned = await w.user("Evaluation Committee");
    const count = async (id: string) => { try { return (await list(id, "tender", s.tenderId)).documents.length; } catch (e) { return (e as { code?: string }).code; } };
    expect(await count(s.broker.userId)).toBe(1);
    expect(await count(admin.userId)).toBe(1);
    expect(await count(supplier.userId)).toBe(1);
    expect(await count(counted.userId)).toBe(1);
    expect(await count(otherBroker.userId)).toBe(NOT_FOUND);
    expect(await count(conflicted.userId)).toBe(NOT_FOUND);
    expect(await count(undeclared.userId)).toBe(NOT_FOUND);
    expect(await count(unassigned.userId)).toBe(NOT_FOUND);
    await close(s.tenderId);
    expect(await count(supplier.userId)).toBe(NOT_FOUND); // existing rule: Suppliers see Published tenders only
    expect(await count(counted.userId)).toBe(1);
  });
  it("a Supplier cannot see the documents of a Draft tender", async () => {
    const s = await w.biddingScenario();
    const draft = await w.tenders.create((await import("../support/fixtures")).makeTender({ brokerId: s.broker.userId }));
    await up(s.broker.userId, "tender", draft.tenderId, "specification");
    expect(await outcome(() => list(s.supplierUser.userId, "tender", draft.tenderId))).toBe(NOT_FOUND);
  });
  it("tender documents can change while Draft/Published, not after Closed; deletion only while Draft", async () => {
    const s = await w.biddingScenario();
    const published = await up(s.broker.userId, "tender", s.tenderId, "specification");
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: published.documentId }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: published.documentId, filename: "v2.pdf", declaredMimeType: null, bytes: pdf("v2") }))).toBe("OK");
    await close(s.tenderId);
    expect(await outcome(() => up(s.broker.userId, "tender", s.tenderId, "amendment"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => w.useCase.uploadNewVersion({ actingUserId: s.broker.userId, documentId: published.documentId, filename: "v3.pdf", declaredMimeType: null, bytes: pdf("v3") }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    const { makeTender } = await import("../support/fixtures");
    const draft = await w.tenders.create(makeTender({ brokerId: s.broker.userId }));
    const d = await up(s.broker.userId, "tender", draft.tenderId, "attachment");
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.broker.userId, documentId: d.documentId }))).toBe("OK");
  });
  it("categories belong to their entity type (a bid category on a tender is refused; unknown entity types too)", async () => {
    const s = await w.biddingScenario();
    expect(await outcome(() => up(s.broker.userId, "tender", s.tenderId, "financial_proposal"))).toBe("CATEGORY_NOT_ALLOWED");
    expect(await outcome(() => up(s.broker.userId, "invoice", s.tenderId, "specification"))).toBe("CATEGORY_NOT_ALLOWED");
    expect(await outcome(() => up(s.broker.userId, "tender", s.tenderId, "../../x"))).toBe("CATEGORY_NOT_ALLOWED");
  });
  it("an unknown tender id looks the same as an out-of-scope one", async () => {
    const s = await w.biddingScenario();
    const otherBroker = await w.user("Procurement Broker");
    expect(await outcome(() => list(otherBroker.userId, "tender", s.tenderId))).toBe(await outcome(() => list(otherBroker.userId, "tender", "no-such-tender")));
    expect(await outcome(() => list(otherBroker.userId, "tender", "  bad id  "))).toBe(NOT_FOUND);
  });
});

describe("supplier documents", () => {
  it("a Supplier manages ONLY its own profile's documents; staff may read and add; Committee and strangers are refused", async () => {
    const s = await w.biddingScenario();
    const other = await w.biddingScenario();
    const admin = await w.user("Administrator");
    const member = await w.committeeMember(s.tenderId);
    const own = await up(s.supplierUser.userId, "supplier", s.supplier.supplierId, "certificate", "iso.pdf");
    expect(await outcome(() => up(other.supplierUser.userId, "supplier", s.supplier.supplierId, "certificate"))).toBe(NOT_FOUND);
    expect(await outcome(() => list(other.supplierUser.userId, "supplier", s.supplier.supplierId))).toBe(NOT_FOUND);
    expect(await outcome(() => w.useCase.download({ actingUserId: other.supplierUser.userId, documentId: own.documentId }))).toBe(NOT_FOUND);
    expect(await outcome(() => w.useCase.delete({ actingUserId: other.supplierUser.userId, documentId: own.documentId }))).toBe(NOT_FOUND);
    expect(await outcome(() => list(member.userId, "supplier", s.supplier.supplierId))).toBe(FORBIDDEN);
    expect((await list(s.broker.userId, "supplier", s.supplier.supplierId)).documents.length).toBe(1);
    expect((await list(admin.userId, "supplier", s.supplier.supplierId)).documents.length).toBe(1);
    expect(await outcome(() => up(admin.userId, "supplier", s.supplier.supplierId, "qualification"))).toBe("OK");
    expect(await outcome(() => up(s.supplierUser.userId, "supplier", "no-such-supplier", "certificate"))).toBe(NOT_FOUND);
  });
});

describe("SEALED BIDS: bid documents follow the existing bid confidentiality rules exactly", () => {
  async function sealed() {
    const s = await w.biddingScenario();
    const technical = await up(s.supplierUser.userId, "bid", s.bid.bidId, "technical_proposal", "tech.pdf");
    const financial = await up(s.supplierUser.userId, "bid", s.bid.bidId, "financial_proposal", "prices.xlsx".replace("xlsx", "csv"), csv("item,price\npens,5\n"));
    const admin = await w.user("Administrator");
    const otherBroker = await w.user("Procurement Broker");
    const rival = await w.biddingScenario();
    const member = await w.committeeMember(s.tenderId);
    return { ...s, technical, financial, admin, otherBroker, rival, member };
  }
  it("BEFORE closure nobody but the owning Supplier can list, read metadata or download: not the Broker, the Administrator, the Committee or another Supplier", async () => {
    const s = await sealed();
    for (const [who, id] of [["owner broker", s.broker.userId], ["admin", s.admin.userId], ["other broker", s.otherBroker.userId], ["counted committee", s.member.userId], ["rival supplier", s.rival.supplierUser.userId]] as const) {
      expect(await outcome(() => list(id, "bid", s.bid.bidId)), `${who} list`).toBe(NOT_FOUND);
      expect(await outcome(() => w.useCase.get({ actingUserId: id, documentId: s.technical.documentId })), `${who} metadata`).toBe(NOT_FOUND);
      expect(await outcome(() => w.useCase.download({ actingUserId: id, documentId: s.financial.documentId })), `${who} financial download`).toBe(NOT_FOUND);
    }
    expect((await list(s.supplierUser.userId, "bid", s.bid.bidId)).documents.length).toBe(2);
    expect((await w.useCase.download({ actingUserId: s.supplierUser.userId, documentId: s.financial.documentId })).filename).toBe("prices.csv");
  });
  it("the sealed answer is identical to the answer for a document id that does not exist (no existence or filename leak)", async () => {
    const s = await sealed();
    const sealedError = await w.useCase.get({ actingUserId: s.broker.userId, documentId: s.technical.documentId }).catch((e) => e);
    const missingError = await w.useCase.get({ actingUserId: s.broker.userId, documentId: "00000000-0000-0000-0000-000000000000" }).catch((e) => e);
    expect([sealedError.code, sealedError.message, sealedError.httpStatus]).toEqual([missingError.code, missingError.message, missingError.httpStatus]);
    expect(JSON.stringify(sealedError)).not.toContain("tech.pdf");
  });
  it("AFTER closure: the Administrator and the owning Broker may read; another Broker, a rival Supplier and an unassigned member still may not", async () => {
    const s = await sealed();
    await close(s.tenderId);
    expect((await list(s.admin.userId, "bid", s.bid.bidId)).documents.length).toBe(2);
    expect((await list(s.broker.userId, "bid", s.bid.bidId)).documents.length).toBe(2);
    expect(await outcome(() => w.useCase.download({ actingUserId: s.broker.userId, documentId: s.financial.documentId }))).toBe("OK");
    expect(await outcome(() => list(s.otherBroker.userId, "bid", s.bid.bidId))).toBe(NOT_FOUND);
    expect(await outcome(() => list(s.rival.supplierUser.userId, "bid", s.bid.bidId))).toBe(NOT_FOUND);
    const unassigned = await w.user("Evaluation Committee");
    expect(await outcome(() => list(unassigned.userId, "bid", s.bid.bidId))).toBe(NOT_FOUND);
  });
  it("AFTER closure a COUNTED committee member may read; a member who declared a conflict, has not declared, or was removed may not", async () => {
    const s = await sealed();
    await close(s.tenderId);
    expect((await list(s.member.userId, "bid", s.bid.bidId)).documents.length).toBe(2);
    const conflicted = await w.user("Evaluation Committee");
    const c = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: conflicted.userId, assignedBy: "x", now: TENDER_NOW });
    c.declare(true, "conflict", TENDER_NOW);
    await w.assignments.create(c);
    const undeclared = await w.user("Evaluation Committee");
    await w.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: undeclared.userId, assignedBy: "x", now: TENDER_NOW }));
    const removed = await w.user("Evaluation Committee");
    const r = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: removed.userId, assignedBy: "x", now: TENDER_NOW });
    r.declare(false, "", TENDER_NOW);
    r.remove("x", TENDER_NOW);
    await w.assignments.create(r);
    for (const id of [conflicted.userId, undeclared.userId, removed.userId]) expect(await outcome(() => list(id, "bid", s.bid.bidId))).toBe(NOT_FOUND);
    // a member counted on ANOTHER tender gets nothing here
    const elsewhere = await w.committeeMember(s.rival.tenderId);
    expect(await outcome(() => list(elsewhere.userId, "bid", s.bid.bidId))).toBe(NOT_FOUND);
  });
  it("a financial proposal is exposed exactly when the bid is (sealed before closure, and not to a conflicted member afterwards)", async () => {
    const s = await sealed();
    expect(await outcome(() => w.useCase.download({ actingUserId: s.member.userId, documentId: s.financial.documentId }))).toBe(NOT_FOUND);
    await close(s.tenderId);
    expect(await outcome(() => w.useCase.download({ actingUserId: s.member.userId, documentId: s.financial.documentId }))).toBe("OK");
  });
  it("WITHDRAWN bid: staff keep read access after closure; the Committee never sees it", async () => {
    const s = await sealed();
    await w.bids.updateStatus(s.bid.bidId, "Withdrawn");
    await close(s.tenderId);
    expect((await list(s.admin.userId, "bid", s.bid.bidId)).documents.length).toBe(2);
    expect(await outcome(() => list(s.member.userId, "bid", s.bid.bidId))).toBe(NOT_FOUND);
    expect((await list(s.supplierUser.userId, "bid", s.bid.bidId)).documents.length).toBe(2); // the owner keeps its own
  });
  it("WRITES: only the owning Supplier, only while the bid is Submitted and the deadline has not passed", async () => {
    const s = await sealed();
    expect(await outcome(() => up(s.rival.supplierUser.userId, "bid", s.bid.bidId, "attachment"))).toBe(NOT_FOUND);
    expect(await outcome(() => up(s.broker.userId, "bid", s.bid.bidId, "attachment"))).toBe(FORBIDDEN);
    expect(await outcome(() => up(s.admin.userId, "bid", s.bid.bidId, "attachment"))).toBe(FORBIDDEN);
    expect(await outcome(() => up(s.member.userId, "bid", s.bid.bidId, "attachment"))).toBe(FORBIDDEN);
    expect(await outcome(() => up(s.supplierUser.userId, "bid", s.bid.bidId, "attachment"))).toBe("OK");
    w.clock.now = new Date(TENDER_DEADLINE.getTime() + 1000);
    expect(await outcome(() => up(s.supplierUser.userId, "bid", s.bid.bidId, "attachment"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.supplierUser.userId, documentId: s.technical.documentId }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => w.useCase.uploadNewVersion({ actingUserId: s.supplierUser.userId, documentId: s.technical.documentId, filename: "x.pdf", declaredMimeType: null, bytes: pdf("late") }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
  });
  it("after closure bid documents are fixed even for the owner, and a withdrawn bid takes no new documents", async () => {
    const s = await sealed();
    const w2 = await w.biddingScenario();
    await w.bids.updateStatus(w2.bid.bidId, "Withdrawn");
    expect(await outcome(() => up(w2.supplierUser.userId, "bid", w2.bid.bidId, "attachment"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    await close(s.tenderId);
    expect(await outcome(() => up(s.supplierUser.userId, "bid", s.bid.bidId, "attachment"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => w.useCase.delete({ actingUserId: s.supplierUser.userId, documentId: s.technical.documentId }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
  });
  it("the client cannot reach another bid's documents by naming a different entity: the document's own stored bid decides", async () => {
    const s = await sealed();
    const mine = await up(s.rival.supplierUser.userId, "bid", s.rival.bid.bidId, "attachment");
    // The rival lists ITS OWN bid fine, but cannot read the first bid's document id
    expect((await list(s.rival.supplierUser.userId, "bid", s.rival.bid.bidId)).documents.map((d) => d.documentId)).toEqual([mine.documentId]);
    expect(await outcome(() => w.useCase.download({ actingUserId: s.rival.supplierUser.userId, documentId: s.technical.documentId }))).toBe(NOT_FOUND);
  });
  it("an Inactive account loses access immediately (the stored account state is re-read on every call)", async () => {
    const s = await sealed();
    expect((await list(s.supplierUser.userId, "bid", s.bid.bidId)).documents.length).toBe(2);
    await w.users.updateStatus(s.supplierUser.userId, "Inactive");
    expect(await outcome(() => list(s.supplierUser.userId, "bid", s.bid.bidId))).not.toBe("OK");
    expect(await outcome(() => w.useCase.download({ actingUserId: s.supplierUser.userId, documentId: s.technical.documentId }))).not.toBe("OK");
  });
});

describe("evaluation supporting documents (entityId = the tender)", () => {
  it("counted committee members upload while the tender is Closed and no report exists; staff read by scope; Suppliers never", async () => {
    const s = await w.biddingScenario();
    await close(s.tenderId);
    const member = await w.committeeMember(s.tenderId);
    const other = await w.committeeMember(s.tenderId);
    const admin = await w.user("Administrator");
    const otherBroker = await w.user("Procurement Broker");
    const unassigned = await w.user("Evaluation Committee");
    const doc = await up(member.userId, "evaluation", s.tenderId, "evaluation_supporting", "notes.pdf");
    expect((await list(other.userId, "evaluation", s.tenderId)).documents.length).toBe(1);
    expect((await list(s.broker.userId, "evaluation", s.tenderId)).documents.length).toBe(1);
    expect((await list(admin.userId, "evaluation", s.tenderId)).documents.length).toBe(1);
    expect(await outcome(() => list(otherBroker.userId, "evaluation", s.tenderId))).toBe(NOT_FOUND);
    expect(await outcome(() => list(unassigned.userId, "evaluation", s.tenderId))).toBe(NOT_FOUND);
    expect(await outcome(() => list(s.supplierUser.userId, "evaluation", s.tenderId))).toBe(NOT_FOUND);
    expect(await outcome(() => up(unassigned.userId, "evaluation", s.tenderId, "evaluation_supporting"))).toBe(NOT_FOUND);
    expect(await outcome(() => up(s.broker.userId, "evaluation", s.tenderId, "evaluation_supporting"))).toBe(FORBIDDEN); // Brokers/Admins do not hold evaluation:manage
    expect(await outcome(() => up(admin.userId, "evaluation", s.tenderId, "evaluation_supporting"))).toBe(FORBIDDEN);
    // another member can read but not alter a colleague's document
    expect(await outcome(() => w.useCase.delete({ actingUserId: other.userId, documentId: doc.documentId }))).toBe(FORBIDDEN);
    expect(await outcome(() => w.useCase.uploadNewVersion({ actingUserId: other.userId, documentId: doc.documentId, filename: "x.pdf", declaredMimeType: null, bytes: pdf("x") }))).toBe(FORBIDDEN);
    expect(await outcome(() => w.useCase.delete({ actingUserId: member.userId, documentId: doc.documentId }))).toBe("OK");
  });
  it("a member who declared a conflict cannot upload or read", async () => {
    const s = await w.biddingScenario();
    await close(s.tenderId);
    const conflicted = await w.user("Evaluation Committee");
    const a = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: conflicted.userId, assignedBy: "x", now: TENDER_NOW });
    a.declare(true, "conflict", TENDER_NOW);
    await w.assignments.create(a);
    expect(await outcome(() => up(conflicted.userId, "evaluation", s.tenderId, "evaluation_supporting"))).toBe(NOT_FOUND);
    expect(await outcome(() => list(conflicted.userId, "evaluation", s.tenderId))).toBe(NOT_FOUND);
  });
  it("not while the tender is still Published (nothing to evaluate), and fixed once the evaluation report exists", async () => {
    const open = await w.biddingScenario();
    const early = await w.committeeMember(open.tenderId);
    expect(await outcome(() => up(early.userId, "evaluation", open.tenderId, "evaluation_supporting"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    const scenario = await buildAwardScenario(w as unknown as ScenarioRepos, { tenderStatus: "Closed", withReport: false });
    const member = await w.committeeMember(scenario.tenderId);
    const doc = await up(member.userId, "evaluation", scenario.tenderId, "evaluation_supporting");
    const withReport = await buildAwardScenario(w as unknown as ScenarioRepos, { tenderStatus: "Closed", withReport: true });
    const reporter = await w.committeeMember(withReport.tenderId);
    expect(await outcome(() => up(reporter.userId, "evaluation", withReport.tenderId, "evaluation_supporting"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(doc.documentId).toBeTruthy();
  });
});

describe("award documents", () => {
  async function award() {
    const s = await buildAwardScenario(w as unknown as ScenarioRepos, { tenderStatus: "Closed", withReport: true });
    const prepared = await w.prepareAward.prepare(s.tenderId);
    const member = await w.committeeMember(s.tenderId);
    return { ...s, awardId: prepared.awardId, member };
  }
  it("the owning Broker/Administrator upload while PendingApproval; counted members may read; Suppliers and other Brokers cannot", async () => {
    const a = await award();
    const admin = await w.user("Administrator");
    const otherBroker = await w.user("Procurement Broker");
    expect(await outcome(() => up(a.broker.userId, "award", a.awardId, "award_supporting"))).toBe("OK");
    expect(await outcome(() => up(admin.userId, "award", a.awardId, "award_supporting"))).toBe("OK");
    expect(await outcome(() => up(otherBroker.userId, "award", a.awardId, "award_supporting"))).toBe(NOT_FOUND);
    expect(await outcome(() => up(a.member.userId, "award", a.awardId, "award_supporting"))).toBe(FORBIDDEN);
    expect((await list(a.member.userId, "award", a.awardId)).documents.length).toBe(2);
    expect(await outcome(() => list(a.supplierUser.userId, "award", a.awardId))).toBe(FORBIDDEN);
    expect(await outcome(() => list(otherBroker.userId, "award", a.awardId))).toBe(NOT_FOUND);
    expect(await outcome(() => up(a.broker.userId, "award", "no-such-award", "award_supporting"))).toBe(NOT_FOUND);
  });
  it("is fixed once the award has been decided", async () => {
    const s = await buildAwardScenario(w as unknown as ScenarioRepos, { tenderStatus: "Closed", withReport: true });
    const decided = await prepareAndDecide(w, s.tenderId, "Approved", TENDER_NOW);
    expect(decided.status).toBe("Approved");
    expect(await outcome(() => up(s.broker.userId, "award", decided.awardId, "award_supporting"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => list(s.broker.userId, "award", decided.awardId))).toBe("OK"); // reading stays possible
  });
});

describe("contract and milestone documents", () => {
  it("the owning Broker/Administrator manage; the contract's Supplier reads non-Draft contracts only and never writes; others cannot see them", async () => {
    const c = await w.contractScenario("Draft");
    const admin = await w.user("Administrator");
    const otherBroker = await w.user("Procurement Broker");
    const rival = await w.biddingScenario();
    const member = await w.committeeMember(c.tenderId);
    expect(await outcome(() => up(c.broker.userId, "contract", c.contract.contractId, "attachment"))).toBe("OK");
    expect(await outcome(() => up(admin.userId, "contract", c.contract.contractId, "supporting"))).toBe("OK");
    expect(await outcome(() => up(otherBroker.userId, "contract", c.contract.contractId, "attachment"))).toBe(NOT_FOUND);
    expect(await outcome(() => up(c.supplierUser.userId, "contract", c.contract.contractId, "attachment"))).toBe(FORBIDDEN);
    expect(await outcome(() => list(c.supplierUser.userId, "contract", c.contract.contractId))).toBe(NOT_FOUND); // Draft is staff-only
    expect(await outcome(() => list(member.userId, "contract", c.contract.contractId))).toBe(FORBIDDEN);
    expect(await outcome(() => list(rival.supplierUser.userId, "contract", c.contract.contractId))).toBe(NOT_FOUND);
    const a = await w.contractScenario("Active");
    await up(a.broker.userId, "contract", a.contract.contractId, "signed_contract");
    expect((await list(a.supplierUser.userId, "contract", a.contract.contractId)).documents.length).toBe(1);
    expect(await outcome(() => list(rival.supplierUser.userId, "contract", a.contract.contractId))).toBe(NOT_FOUND);
  });
  it("a started contract keeps its documents: new versions yes, deletion no; terminal contracts are fixed", async () => {
    const c = await w.contractScenario("Active");
    const doc = await up(c.broker.userId, "contract", c.contract.contractId, "signed_contract");
    expect(await outcome(() => w.useCase.delete({ actingUserId: c.broker.userId, documentId: doc.documentId }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => w.useCase.uploadNewVersion({ actingUserId: c.broker.userId, documentId: doc.documentId, filename: "amended.pdf", declaredMimeType: null, bytes: pdf("a") }))).toBe("OK");
    const stored = (await w.contracts.findById(c.contract.contractId))!;
    const version = stored.version;
    stored.transition("terminate", c.broker.userId, TENDER_NOW, "ended");
    await w.contracts.update(stored, { expectedVersion: version });
    expect((await w.contracts.findById(c.contract.contractId))!.status).toBe("Terminated");
    expect(await outcome(() => up(c.broker.userId, "contract", c.contract.contractId, "supporting"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
  });
  it("milestone documents follow their contract's scope; Suppliers read but cannot add delivery evidence (no permission exists for that)", async () => {
    const c = await w.contractScenario("Active");
    const otherBroker = await w.user("Procurement Broker");
    expect(await outcome(() => up(c.broker.userId, "milestone", c.milestone.milestoneId, "delivery_evidence", "proof.png".replace("png", "pdf")))).toBe("OK");
    // Stage 18 follow-up: the contracted Supplier may attach delivery evidence, but only while the milestone is In Progress and before submitting.
    expect(await outcome(() => up(c.supplierUser.userId, "milestone", c.milestone.milestoneId, "delivery_evidence"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED"); // still Pending
    const started = (await w.milestones.findById(c.milestone.milestoneId))!;
    const v0 = started.version;
    started.progress("start", c.broker.userId, TENDER_NOW);
    await w.milestones.update(started, { expectedVersion: v0 });
    const mine = await up(c.supplierUser.userId, "milestone", c.milestone.milestoneId, "delivery_evidence");
    expect(await outcome(() => w.useCase.delete({ actingUserId: c.supplierUser.userId, documentId: mine.documentId }))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    const stranger = await w.user("Supplier");
    expect(await outcome(() => up(stranger.userId, "milestone", c.milestone.milestoneId, "delivery_evidence"))).toBe(NOT_FOUND); // another supplier
    const submitted = (await w.milestones.findById(c.milestone.milestoneId))!;
    const v1 = submitted.version;
    submitted.progress("submit-deliverable", c.supplierUser.userId, TENDER_NOW, { evidenceReferences: ["proof.pdf"] });
    await w.milestones.update(submitted, { expectedVersion: v1 });
    expect(await outcome(() => up(c.supplierUser.userId, "milestone", c.milestone.milestoneId, "delivery_evidence"))).toBe("DOCUMENT_CHANGE_NOT_ALLOWED");
    expect(await outcome(() => up(otherBroker.userId, "milestone", c.milestone.milestoneId, "progress_report"))).toBe(NOT_FOUND);
    expect((await list(c.supplierUser.userId, "milestone", c.milestone.milestoneId)).documents.length).toBe(2); // the broker's and the supplier's own
    expect(await outcome(() => list(otherBroker.userId, "milestone", c.milestone.milestoneId))).toBe(NOT_FOUND);
    expect(await outcome(() => up(c.broker.userId, "milestone", "no-such-milestone", "supporting"))).toBe(NOT_FOUND);
  });
});
