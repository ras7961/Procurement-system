import { Contract } from "@/entities/Contract";
import { ContractMilestone } from "@/entities/ContractMilestone";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { User } from "@/entities/User";
import { DocumentController } from "@/controllers/DocumentController";
import type { Container } from "@/infrastructure/container";
import { generateId } from "@/shared/utilities/uuid";
import { BidSubmissionUseCase } from "@/usecases/bid/BidSubmissionUseCase";
import { DocumentAccessPolicy } from "@/usecases/document/DocumentAccessPolicy";
import { DocumentManagementUseCase, type DocumentAuditEvent } from "@/usecases/document/DocumentManagementUseCase";
import { installContainer } from "./authApiTestKit";
import { InMemoryDocumentRepository } from "./InMemoryDocumentRepository";
import { InMemoryDocumentStorage } from "./InMemoryDocumentStorage";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "./inMemoryEvaluationApiWorld";
import { TENDER_NOW, makeBid, makeSupplier, makeTender } from "./fixtures";

export const MAX_TEST_BYTES = 1024 * 1024;
export type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
export interface Actor { cookie: string; userId: string }
const PASSWORD = "correct horse battery";

/**
 * IN-MEMORY world for the Stage 8 document tests: the REAL document use case, access policy, controller, routes, authentication and the
 * existing use cases, over in-memory repositories and an in-memory storage (NOT MongoDB, NOT the local-disk storage).
 */
export async function createDocumentWorld() {
  const w = await createInMemoryEvaluationApiWorld();
  const storage = new InMemoryDocumentStorage();
  const documents = new InMemoryDocumentRepository();
  const audit: DocumentAuditEvent[] = [];
  const orphans: unknown[] = [];
  const bidUseCase = new BidSubmissionUseCase(w.authorize, w.bids, w.tenders, w.suppliers, () => w.clock.now, undefined, w.assignments);
  const policy = new DocumentAccessPolicy(w.authorize, w.tenders, w.suppliers, w.bids, w.awards, w.contracts, w.milestones, w.assignments, w.reports, w.reevaluations, (i) => bidUseCase.getBid(i), () => w.clock.now);
  const useCase = new DocumentManagementUseCase(documents, storage, policy, MAX_TEST_BYTES, () => w.clock.now, (e) => void audit.push(e), (e) => void orphans.push(e));
  const controller = new DocumentController(useCase, w.guard, w.options, MAX_TEST_BYTES);
  installContainer({ authenticationController: w.authenticationController, documentController: controller } as unknown as Container);

  let counter = 0;
  async function user(roleName: RoleName): Promise<{ userId: string; email: string }> {
    const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(counter += 1)}@example.com`;
    const role = (await w.roles.findByName(roleName))!;
    const created = await w.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await w.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
    return { userId: created.userId, email };
  }
  async function login(roleName: RoleName): Promise<Actor> {
    const { userId, email } = await user(roleName);
    return loginUser(userId, email);
  }
  async function loginUser(userId: string, email: string): Promise<Actor> {
    const response = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
    return { cookie: (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "", userId };
  }

  /** A supplier with a profile and a SUBMITTED bid on a Published tender (deadline in the future). */
  async function biddingScenario() {
    const broker = await user("Procurement Broker");
    const tender = makeTender({ brokerId: broker.userId });
    tender.publish(TENDER_NOW);
    await w.tenders.create(tender);
    const supplierUser = await user("Supplier");
    const supplier = makeSupplier({ userId: supplierUser.userId });
    await w.suppliers.create(supplier);
    const bid = makeBid({ tenderId: tender.tenderId, supplierId: supplier.supplierId });
    await w.bids.create(bid);
    return { broker, tender, tenderId: tender.tenderId, supplierUser, supplier, bid };
  }
  async function committeeMember(tenderId: string, counted = true) {
    const member = await user("Evaluation Committee");
    const a = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId, evaluatorId: member.userId, assignedBy: "admin", now: TENDER_NOW });
    if (counted) a.declare(false, "", TENDER_NOW);
    await w.assignments.create(a);
    return member;
  }
  async function contractScenario(status: "Draft" | "Active" = "Draft") {
    const s = await biddingScenario();
    const contract = Contract.create({ contractId: generateId(), tenderId: s.tenderId, supplierId: s.supplier.supplierId, awardId: generateId(), evaluationReportId: generateId(), bidId: s.bid.bidId, brokerId: s.broker.userId, createdBy: "u", now: TENDER_NOW, contractTitle: "Supply", contractDescription: "Goods", contractAmount: 100000, startDate: new Date(TENDER_NOW.getTime() + 86_400_000), endDate: new Date(TENDER_NOW.getTime() + 300 * 86_400_000), termsAndConditions: "Standard terms apply." });
    if (status === "Active") contract.transition("activate", s.broker.userId, TENDER_NOW);
    await w.contracts.create(contract);
    const milestone = ContractMilestone.create({ milestoneId: generateId(), contractId: contract.contractId, milestoneName: "Delivery", description: "First batch", dueDate: new Date(TENDER_NOW.getTime() + 30 * 86_400_000), paymentAmount: 1000, createdBy: s.broker.userId, now: TENDER_NOW });
    await w.milestones.create(milestone);
    return { ...s, contract, milestone };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function call(handler: (request: Request, context: never) => Promise<Response>, actor: Actor | null, method: string, path: string, params: Record<string, string> = {}, body?: Uint8Array | object | string, headers: Record<string, string> = {}): Promise<{ status: number; raw: Uint8Array; json: any; headers: Headers }> {
    const raw = body instanceof Uint8Array || typeof body === "string" ? body : body === undefined ? undefined : JSON.stringify(body);
    const res = await handler(new Request(`${APP_ORIGIN}${path}`, { method, headers: { Origin: APP_ORIGIN, ...(actor ? { Cookie: actor.cookie } : {}), ...(body !== undefined && !(body instanceof Uint8Array) && typeof body !== "string" ? { "Content-Type": "application/json" } : {}), ...headers }, ...(raw === undefined ? {} : { body: raw as BodyInit }) }), { params: Promise.resolve(params) } as never);
    const bytes = new Uint8Array(await res.arrayBuffer());
    let json: unknown = null;
    try { json = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* binary download */ }
    return { status: res.status, raw: bytes, json, headers: res.headers };
  }

  return { ...w, storage, documents, audit, orphans, useCase, policy, controller, user, login, loginUser, biddingScenario, committeeMember, contractScenario, call, dispose: w.dispose };
}
export type DocumentWorld = Awaited<ReturnType<typeof createDocumentWorld>>;
