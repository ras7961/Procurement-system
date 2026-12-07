import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as createContractRoute, GET as listContractsRoute } from "@/app/api/contracts/route";
import { GET as getContractRoute, PATCH as patchContractRoute } from "@/app/api/contracts/[id]/route";
import { POST as statusRoute } from "@/app/api/contracts/[id]/status/route";
import { GET as summaryRoute } from "@/app/api/contracts/[id]/summary/route";
import { POST as amendRoute, GET as amendmentsRoute } from "@/app/api/contracts/[id]/amendments/route";
import { POST as createMilestoneRoute, GET as listMilestonesRoute } from "@/app/api/contracts/[id]/milestones/route";
import { PATCH as patchMilestoneRoute } from "@/app/api/contracts/[id]/milestones/[milestoneId]/route";
import { POST as progressRoute } from "@/app/api/contracts/[id]/milestones/[milestoneId]/progress/route";
import { GET as overdueRoute } from "@/app/api/milestones/overdue/route";
import { POST as createPerfRoute, GET as listPerfRoute } from "@/app/api/contracts/[id]/performance/route";
import { PATCH as patchPerfRoute } from "@/app/api/contracts/[id]/performance/[performanceId]/route";
import { POST as completePerfRoute } from "@/app/api/contracts/[id]/performance/[performanceId]/complete/route";
import { GET as supplierPerfRoute } from "@/app/api/suppliers/[id]/performance/route";
import { User } from "@/entities/User";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { generateId } from "@/shared/utilities/uuid";
import { makeSupplier, TENDER_NOW } from "../support/fixtures";
import { buildAwardScenario } from "../support/awardScenario";
import { prepareAndDecide } from "../support/approvedAward";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
interface Actor { cookie: string; userId: string }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface Sent { status: number; raw: string; body: any; headers: Headers }
type Handler = (r: Request, c: never) => Promise<Response>;

const PASSWORD = "correct horse battery";
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let counter = 0;
beforeAll(async () => { world = await createInMemoryEvaluationApiWorld(); });
afterAll(() => world.dispose());

async function send(handler: Handler, actor: Actor | null, method: string, path: string, params: Record<string, string>, body?: unknown, origin: string = APP_ORIGIN): Promise<Sent> {
  const request = new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers: { Origin: origin, ...(actor ? { Cookie: actor.cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handler(request, { params: Promise.resolve(params) } as never);
  const raw = await response.text();
  return { status: response.status, raw, body: JSON.parse(raw), headers: response.headers };
}
async function loginAs(roleName: RoleName): Promise<Actor> {
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
  const role = (await world.roles.findByName(roleName))!;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const response = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId: user.userId };
}

const D = (days: number) => new Date(TENDER_NOW.getTime() + days * 86_400_000).toISOString();
const terms = { contractTitle: "Office furniture supply", contractDescription: "Desks and chairs", contractAmount: 100000, startDate: D(1), endDate: D(120), termsAndConditions: "Standard terms apply." };

interface Scenario { admin: Actor; broker: Actor; otherBroker: Actor; supplier: Actor; otherSupplier: Actor; member: Actor; tenderId: string; supplierId: string; awardId: string }
/**
 * Stage 6D: an APPROVED award (prepared by the real internal preparation, decided through the real decision repository, which also
 * awards the tender) for a broker-owned tender with one eligible winning bid by a registered, logged-in supplier.
 * `Pending` leaves the award undecided and the tender Closed.
 */
async function scenario(state: "Approved" | "Pending" = "Approved"): Promise<Scenario> {
  const [admin, broker, otherBroker, supplier, otherSupplier, member] = await Promise.all((["Administrator", "Procurement Broker", "Procurement Broker", "Supplier", "Supplier", "Evaluation Committee"] as RoleName[]).map(loginAs));
  await world.suppliers.create(makeSupplier({ userId: otherSupplier!.userId }));
  const built = await buildAwardScenario(world, { brokerId: broker!.userId, supplierUserId: supplier!.userId });
  const award = await prepareAndDecide(world, built.tenderId, state === "Approved" ? "Approved" : null, new Date(TENDER_NOW.getTime() + 86_400_000));
  world.clock.now = new Date(TENDER_NOW.getTime() + 2 * 86_400_000);
  return { admin: admin!, broker: broker!, otherBroker: otherBroker!, supplier: supplier!, otherSupplier: otherSupplier!, member: member!, tenderId: built.tenderId, supplierId: built.supplier.supplierId, awardId: award.awardId };
}

const create = (a: Actor | null, s: Scenario, extra: object = {}, origin?: string) => send(createContractRoute, a, "POST", "/api/contracts", {}, { awardId: s.awardId, ...terms, ...extra }, origin);
const get = (a: Actor | null, id: string) => send(getContractRoute, a, "GET", `/api/contracts/${id}`, { id });
const status = (a: Actor | null, id: string, body: object) => send(statusRoute, a, "POST", `/api/contracts/${id}/status`, { id }, body);
async function activeContract(s: Scenario) {
  const id = (await create(s.broker, s)).body.data.contract.contractId as string;
  expect((await status(s.broker, id, { action: "activate" })).status).toBe(200);
  return id;
}
const addMilestone = (a: Actor, id: string, extra: object = {}) => send(createMilestoneRoute, a, "POST", `/api/contracts/${id}/milestones`, { id }, { milestoneName: "Delivery 1", description: "First batch", dueDate: D(30), paymentAmount: 40000, ...extra });
const progress = (a: Actor, id: string, milestoneId: string, body: object) => send(progressRoute, a, "POST", `/api/contracts/${id}/milestones/${milestoneId}/progress`, { id, milestoneId }, body);

describe("contract creation gate (approved award only)", () => {
  it("the contract is created by the tender's own broker; the assigned approver (another broker) cannot create it", async () => {
    const s = await scenario();
    const approver = await loginAs("Procurement Broker");
    await world.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId: approver.userId, tenderId: s.tenderId, assignedBy: "admin", now: new Date(), expiresAt: new Date("2032-01-01T00:00:00Z") })); // the world clock is in 2030
    expect((await create(approver, s)).status).toBe(404);
    expect((await create(s.otherBroker, s)).status).toBe(404);
    const made = await create(s.broker, s);
    expect(made.status).toBe(201);
    expect(made.body.data.contract.brokerId).toBe(s.broker.userId);
    expect((await status(approver, made.body.data.contract.contractId, { action: "activate" })).status).toBe(404);
  });
  it("is refused while the award is only Pending (the tender is Closed): no contract without an approved award", async () => {
    const s = await scenario("Pending");
    for (const actor of [s.broker, s.admin]) {
      const r = await create(actor, s);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe("AWARD_NOT_APPROVED");
    }
    expect((await world.contracts.findByTenderId(s.tenderId))).toBeNull();
  });

  it("creates a Draft contract from an approved award, with the tender's broker, the award's supplier and bid, and an audit history", async () => {
    const s = await scenario();
    const r = await create(s.broker, s);
    expect(r.status).toBe(201);
    expect(r.headers.get("cache-control")).toMatch(/no-store/);
    const award = (await world.awards.findById(s.awardId))!;
    expect(r.body.data.contract).toMatchObject({
      status: "Draft", tenderId: s.tenderId, supplierId: s.supplierId, brokerId: s.broker.userId, contractAmount: 100000, version: 1,
      awardId: s.awardId, evaluationReportId: award.evaluationReportId, bidId: award.recommendedBidId,
    });
    expect(r.body.data.contract.contractReference).toMatch(/^CT-\d{4}-/);
    expect(r.body.data.contract.history[0]).toMatchObject({ action: "created", by: s.broker.userId, note: `from approved award ${s.awardId}` });
  });

  it("refuses a second contract for the same tender or award, and a broker who does not own the tender", async () => {
    const s = await scenario();
    expect((await create(s.broker, s)).status).toBe(201);
    expect((await create(s.broker, s, { contractTitle: "Another title" })).status).toBe(409); // not an identical retry
    expect((await create(s.admin, s)).status).toBe(409); // another caller
    const s2 = await scenario();
    expect((await create(s2.otherBroker, s2)).status).toBe(404);
  });

  it("is limited to Administrator and Broker, needs a trusted origin and a strict body that names only the award", async () => {
    const s = await scenario();
    expect((await create(s.supplier, s)).status).toBe(403);
    expect((await create(s.member, s)).status).toBe(403);
    expect((await create(null, s)).status).toBe(401);
    expect((await create(s.broker, s, {}, "https://evil.example")).status).toBeGreaterThanOrEqual(400);
    for (const extra of [{ status: "Active" }, { brokerId: "x" }, { version: 9 }, { createdBy: "x" }, { supplierId: "other" }, { bidId: "other" }, { tenderId: "other" }, { evaluationReportId: "x" }]) expect((await create(s.broker, s, extra)).status).toBe(400);
    expect((await create(s.broker, s, { contractAmount: -5 })).status).toBe(400);
    expect((await create(s.broker, s, { endDate: D(0) })).status).toBe(400);
    expect((await create(s.broker, s, { startDate: "not a date" })).status).toBe(400);
    expect((await world.contracts.findByTenderId(s.tenderId))).toBeNull();
  });
});

describe("reading contracts: ownership and role scope", () => {
  it("shows Admin everything, a Broker only their own, a Supplier only its own non-Draft contracts; committee never", async () => {
    const s = await scenario();
    const id = (await create(s.broker, s)).body.data.contract.contractId as string;
    expect((await get(s.admin, id)).status).toBe(200);
    expect((await get(s.broker, id)).status).toBe(200);
    expect((await get(s.otherBroker, id)).status).toBe(404);
    expect((await get(s.supplier, id)).status).toBe(404); // Draft is not official yet
    expect((await get(s.member, id)).status).toBe(403);
    await status(s.broker, id, { action: "activate" });
    expect((await get(s.supplier, id)).status).toBe(200);
    expect((await get(s.otherSupplier, id)).status).toBe(404);
    const list = (a: Actor) => send(listContractsRoute, a, "GET", "/api/contracts", {});
    expect((await list(s.supplier)).body.data.contracts.map((c: { contractId: string }) => c.contractId)).toEqual([id]);
    expect((await list(s.otherSupplier)).body.data.contracts).toEqual([]);
    expect((await list(s.otherBroker)).body.data.contracts).toEqual([]);
    expect((await send(listContractsRoute, s.admin, "GET", "/api/contracts?status=Bogus", {})).status).toBe(400);
  });

  it("lets a Supplier read but never change contract terms, milestones, amendments or status", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    expect((await send(patchContractRoute, s.supplier, "PATCH", `/api/contracts/${id}`, { id }, { contractTitle: "Mine" })).status).toBe(403);
    expect((await status(s.supplier, id, { action: "terminate", reason: "x" })).status).toBe(403);
    expect((await addMilestone(s.supplier, id)).status).toBe(403);
    expect((await send(amendRoute, s.supplier, "POST", `/api/contracts/${id}/amendments`, { id }, { reason: "r", effectiveDate: D(5), changes: { contractAmount: 1 } })).status).toBe(403);
    expect((await send(amendmentsRoute, s.supplier, "GET", `/api/contracts/${id}/amendments`, { id })).status).toBe(200);
  });
});

describe("contract lifecycle", () => {
  it("edits terms only in Draft, then uses the explicit status transitions with required reasons", async () => {
    const s = await scenario();
    const id = (await create(s.broker, s)).body.data.contract.contractId as string;
    const patch = (body: object) => send(patchContractRoute, s.broker, "PATCH", `/api/contracts/${id}`, { id }, body);
    const edited = await patch({ contractTitle: "Renamed", contractAmount: 90000 });
    expect(edited.status).toBe(200);
    expect(edited.body.data.contract.history.at(-1).changes).toEqual(expect.arrayContaining([{ field: "contractTitle", previousValue: "Office furniture supply", newValue: "Renamed" }]));
    expect((await patch({})).status).toBe(400);
    expect((await status(s.broker, id, { action: "terminate", reason: "x" })).status).toBe(409); // Draft cannot be terminated
    expect((await status(s.broker, id, { action: "activate" })).status).toBe(200);
    expect((await patch({ contractTitle: "Again" })).status).toBe(409); // official terms change only by amendment
    expect((await status(s.broker, id, { action: "suspend" })).status).toBe(400); // reason required
    expect((await status(s.broker, id, { action: "suspend", reason: "Dispute" })).body.data.contract.status).toBe("Suspended");
    expect((await status(s.broker, id, { action: "resume" })).body.data.contract.status).toBe("Active");
    expect((await status(s.otherBroker, id, { action: "terminate", reason: "x" })).status).toBe(404);
    const done = await status(s.broker, id, { action: "terminate", reason: "Breach" });
    expect(done.body.data.contract.status).toBe("Terminated");
    expect((await status(s.broker, id, { action: "resume" })).status).toBe(409);
    expect((await status(s.broker, id, { action: "bogus" })).status).toBe(400);
  });

  it("cannot be completed while a milestone is unfinished", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    await addMilestone(s.broker, id);
    const r = await status(s.broker, id, { action: "complete" });
    expect(r.status).toBe(409);
    expect((await get(s.broker, id)).body.data.contract.status).toBe("Active");
  });
});

describe("amendments preserve history", () => {
  it("records previous and new values, bumps the sequence and never rewrites the original", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    const amend = (changes: object, reason = "Scope increase") => send(amendRoute, s.broker, "POST", `/api/contracts/${id}/amendments`, { id }, { reason, effectiveDate: D(10), changes });
    const first = await amend({ contractAmount: 120000, endDate: D(150) });
    expect(first.status).toBe(201);
    expect(first.body.data.amendment).toMatchObject({ sequence: 1, reason: "Scope increase", recordedBy: s.broker.userId });
    expect(first.body.data.amendment.changes).toEqual(expect.arrayContaining([{ field: "contractAmount", previousValue: 100000, newValue: 120000 }]));
    const second = await amend({ contractAmount: 130000 }, "Second change");
    expect(second.body.data.amendment.sequence).toBe(2);
    expect(second.body.data.amendment.changes[0]).toMatchObject({ previousValue: 120000, newValue: 130000 });
    const contract = (await get(s.admin, id)).body.data.contract;
    expect(contract).toMatchObject({ contractAmount: 130000, originalContractAmount: 100000, amendmentCount: 2 });
    const listed = await send(amendmentsRoute, s.admin, "GET", `/api/contracts/${id}/amendments`, { id });
    expect(listed.body.data.amendments.map((a: { sequence: number }) => a.sequence)).toEqual([1, 2]);
    // invalid amendments change nothing
    expect((await amend({})).status).toBe(400);
    expect((await amend({ contractAmount: 130000 })).status).toBe(400); // not a change
    expect((await amend({ status: "Active" })).status).toBe(400); // not amendable
    expect((await get(s.admin, id)).body.data.contract.amendmentCount).toBe(2);
  });

  it("is refused on a Draft contract, and may not undercut planned milestones", async () => {
    const s = await scenario();
    const draft = (await create(s.broker, s)).body.data.contract.contractId as string;
    const body = { reason: "r", effectiveDate: D(5), changes: { contractAmount: 5000 } };
    expect((await send(amendRoute, s.broker, "POST", `/api/contracts/${draft}/amendments`, { id: draft }, body)).status).toBe(409);
    const s2 = await scenario();
    const id = await activeContract(s2);
    await addMilestone(s2.broker, id, { dueDate: D(100), paymentAmount: 60000 });
    expect((await send(amendRoute, s2.broker, "POST", `/api/contracts/${id}/amendments`, { id }, { reason: "r", effectiveDate: D(5), changes: { contractAmount: 50000 } })).status).toBe(400);
    expect((await send(amendRoute, s2.broker, "POST", `/api/contracts/${id}/amendments`, { id }, { reason: "r", effectiveDate: D(5), changes: { endDate: D(90) } })).status).toBe(400);
  });
});

describe("milestones and delivery tracking", () => {
  it("lets the contracted supplier start and submit a deliverable, but only the broker verifies, approves or rejects", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    const m = (await addMilestone(s.broker, id)).body.data.milestone;
    expect((await progress(s.otherSupplier, id, m.milestoneId, { action: "start" })).status).toBe(404); // not their contract
    expect((await progress(s.supplier, id, m.milestoneId, { action: "start" })).body.data.milestone.status).toBe("In Progress");
    expect((await progress(s.supplier, id, m.milestoneId, { action: "submit-deliverable", evidenceReferences: ["doc-1"] })).status).toBe(200);
    for (const action of ["verify", "approve", "reject"]) expect((await progress(s.supplier, id, m.milestoneId, { action, notes: "x" })).status).toBe(403);
    expect((await progress(s.broker, id, m.milestoneId, { action: "verify", notes: "Checked" })).status).toBe(200);
    expect((await progress(s.broker, id, m.milestoneId, { action: "approve" })).body.data.milestone.status).toBe("Completed");
  });
  it("runs start → submit → verify → approve with history, and rejects out-of-order steps", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    const m = (await addMilestone(s.broker, id)).body.data.milestone;
    expect(m).toMatchObject({ status: "Pending", paymentAmount: 40000, isOverdue: false });
    expect((await progress(s.broker, id, m.milestoneId, { action: "approve" })).status).toBe(409);
    expect((await progress(s.broker, id, m.milestoneId, { action: "start" })).body.data.milestone.status).toBe("In Progress");
    expect((await progress(s.broker, id, m.milestoneId, { action: "verify", notes: "n" })).status).toBe(409); // nothing submitted
    expect((await progress(s.broker, id, m.milestoneId, { action: "submit-deliverable", evidenceReferences: ["doc-1"] })).status).toBe(200);
    expect((await progress(s.broker, id, m.milestoneId, { action: "verify" })).status).toBe(400); // notes required
    expect((await progress(s.broker, id, m.milestoneId, { action: "verify", notes: "Counted 40 desks" })).status).toBe(200);
    const done = (await progress(s.broker, id, m.milestoneId, { action: "approve" })).body.data.milestone;
    expect(done).toMatchObject({ status: "Completed", evidenceReferences: ["doc-1"], verificationNotes: "Counted 40 desks" });
    expect(done.history.map((h: { action: string }) => h.action)).toEqual(["created", "start", "submit-deliverable", "verify", "approve"]);
    expect((await progress(s.supplier, id, m.milestoneId, { action: "start" })).status).toBe(409); // allowed role, but the milestone is already Completed
    expect((await progress(s.broker, id, m.milestoneId, { action: "start", extra: 1 })).status).toBe(400);
    expect((await status(s.broker, id, { action: "complete" })).body.data.contract.status).toBe("Completed");
  });

  it("keeps milestones inside the contract period and the contract amount, and tracks due-date changes", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    expect((await addMilestone(s.broker, id, { dueDate: D(500) })).status).toBe(400);
    expect((await addMilestone(s.broker, id, { dueDate: D(0) })).status).toBe(400);
    expect((await addMilestone(s.broker, id, { paymentAmount: 100001 })).status).toBe(400);
    const m = (await addMilestone(s.broker, id, { paymentAmount: 60000 })).body.data.milestone;
    expect((await addMilestone(s.broker, id, { paymentAmount: 40001 })).status).toBe(400);
    const patch = (body: object) => send(patchMilestoneRoute, s.broker, "PATCH", `/api/contracts/${id}/milestones/${m.milestoneId}`, { id, milestoneId: m.milestoneId }, body);
    const moved = await patch({ dueDate: D(45), reason: "Supplier delay agreed" });
    expect(moved.status).toBe(200);
    expect(moved.body.data.milestone.originalDueDate).toBe(D(30));
    expect(moved.body.data.milestone.dueDate).toBe(D(45));
    expect((await patch({})).status).toBe(400);
    expect((await patch({ dueDate: D(46) })).status).toBe(400); // a reason is required
    expect((await send(patchMilestoneRoute, s.broker, "PATCH", `/api/contracts/${id}/milestones/unknown`, { id, milestoneId: "unknown" }, { description: "x" })).status).toBe(404);
  });

  it("derives overdue status and lists overdue milestones within each caller's scope", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    const m = (await addMilestone(s.broker, id, { dueDate: D(10) })).body.data.milestone;
    const overdue = (a: Actor) => send(overdueRoute, a, "GET", "/api/milestones/overdue", {});
    expect((await overdue(s.admin)).body.data.milestones).toEqual([]);
    world.clock.now = new Date(TENDER_NOW.getTime() + 20 * 86_400_000);
    const seen = (await overdue(s.broker)).body.data.milestones;
    expect(seen.map((x: { milestoneId: string }) => x.milestoneId)).toEqual([m.milestoneId]);
    expect(seen[0].isOverdue).toBe(true);
    expect((await overdue(s.admin)).body.data.milestones.some((x: { milestoneId: string }) => x.milestoneId === m.milestoneId)).toBe(true);
    expect((await overdue(s.otherBroker)).body.data.milestones).toEqual([]);
    expect((await overdue(s.otherSupplier)).body.data.milestones).toEqual([]);
    expect((await overdue(s.supplier)).body.data.milestones).toHaveLength(1);
    expect((await overdue(s.member)).status).toBe(403);
    const sum = (await send(summaryRoute, s.broker, "GET", `/api/contracts/${id}/summary`, { id })).body.data;
    expect(sum.milestones).toMatchObject({ total: 1, overdue: 1 });
    expect(sum.plannedPayments).toMatchObject({ total: 40000, forCompletedMilestones: 0, unallocated: 60000 });
    expect((await send(listMilestonesRoute, s.supplier, "GET", `/api/contracts/${id}/milestones`, { id })).status).toBe(200);
  });
});

describe("supplier performance", () => {
  it("is a human-scored, explainable record; Completed records are immutable; suppliers have no access", async () => {
    const s = await scenario();
    const id = await activeContract(s);
    const base = `/api/contracts/${id}/performance`;
    const made = await send(createPerfRoute, s.broker, "POST", base, { id }, { deliveryScore: 90, qualityScore: 80 });
    expect(made.status).toBe(201);
    const rec = made.body.data.record;
    expect(rec).toMatchObject({ supplierId: s.supplierId, contractId: id, evaluatorId: s.broker.userId, status: "In Progress", overallScore: null });
    const ids = { id, performanceId: rec.performanceId };
    const path = `${base}/${rec.performanceId}`;
    expect((await send(completePerfRoute, s.broker, "POST", `${path}/complete`, ids, {})).status).toBe(400); // missing scores / comments
    for (const forged of [{ overallScore: 100 }, { aiGenerated: true }, { status: "Completed" }, { evaluatorId: "x" }, { analysisId: "a" }]) {
      expect((await send(patchPerfRoute, s.broker, "PATCH", path, ids, forged)).status).toBe(400);
    }
    expect((await send(patchPerfRoute, s.broker, "PATCH", path, ids, { deliveryScore: 101 })).status).toBe(400);
    await send(patchPerfRoute, s.broker, "PATCH", path, ids, { complianceScore: 70, communicationScore: 60, comments: "Delivered late once; documents were complete." });
    const completed = await send(completePerfRoute, s.broker, "POST", `${path}/complete`, ids, {});
    expect(completed.status).toBe(200);
    expect(completed.body.data.record).toMatchObject({ status: "Completed", overallScore: 75 });
    expect((await send(patchPerfRoute, s.broker, "PATCH", path, ids, { deliveryScore: 10 })).status).toBe(409);
    expect((await send(completePerfRoute, s.broker, "POST", `${path}/complete`, ids, {})).status).toBe(409);
    expect((await send(listPerfRoute, s.supplier, "GET", base, { id })).status).toBe(403);
    expect((await send(createPerfRoute, s.supplier, "POST", base, { id }, {})).status).toBe(403);
    expect((await send(listPerfRoute, s.otherBroker, "GET", base, { id })).status).toBe(404);
    expect((await send(listPerfRoute, s.member, "GET", base, { id })).status).toBe(403);
    const history = await send(supplierPerfRoute, s.admin, "GET", `/api/suppliers/${s.supplierId}/performance`, { id: s.supplierId });
    expect(history.body.data).toMatchObject({ completedCount: 1, averageOverallScore: 75 });
    expect((await send(supplierPerfRoute, s.otherBroker, "GET", `/api/suppliers/${s.supplierId}/performance`, { id: s.supplierId })).body.data.records).toEqual([]);
  });

  it("cannot be created for a Draft contract", async () => {
    const s = await scenario();
    const id = (await create(s.broker, s)).body.data.contract.contractId as string;
    expect((await send(createPerfRoute, s.broker, "POST", `/api/contracts/${id}/performance`, { id }, {})).status).toBe(409);
  });
});

describe("structural guarantees", () => {
  const root = join(__dirname, "..", "..", "src");
  it("the performance and contract use cases never depend on the AI service or AI analyses", () => {
    for (const file of ["usecases/performance/SupplierPerformanceUseCase.ts", "usecases/contract/ContractAdministrationUseCase.ts", "usecases/contract/contractAccess.ts", "entities/SupplierPerformance.ts", "entities/Contract.ts"]) {
      expect(readFileSync(join(root, file), "utf8")).not.toMatch(/AIAnalysis|AIService|AIDecisionSupport|ollama/i);
    }
  });
  it("exposes no award-approval route and no payment-processing route", () => {
    const routes: string[] = [];
    const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) walk(join(dir, e.name)); else routes.push(join(dir, e.name)); } };
    walk(join(root, "app", "api"));
    // Stage 6B compatibility: only the read-only award routes (awards/route.ts, awards/[id]/route.ts) are allowed; they are GET-only (asserted in award-api.test.ts).
    expect(routes.filter((r) => /award|approve-tender|payment|pay\b/i.test(r) && !/[\\/]api[\\/]awards[\\/](\[id\][\\/])?route\.ts$/.test(r) && !/[\\/]api[\\/]awards[\\/]\[id\][\\/](approve|reject|return|reevaluation)[\\/]route\.ts$/.test(r) && !/[\\/]api[\\/]tenders[\\/]\[id\][\\/]reevaluations[\\/]route\.ts$/.test(r))).toEqual([]);
    expect(existsSync(join(root, "app", "api", "contracts", "[id]", "payments"))).toBe(false);
  });
});
