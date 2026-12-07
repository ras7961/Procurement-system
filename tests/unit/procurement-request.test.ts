import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { User } from "@/entities/User";
import { ProcurementRequestController } from "@/controllers/ProcurementRequestController";
import { ProcurementRequestUseCase } from "@/usecases/request/ProcurementRequestUseCase";
import { TenderManagementUseCase } from "@/usecases/tender/TenderManagementUseCase";
import { generateId } from "@/shared/utilities/uuid";
import { InMemoryProcurementRequestRepository } from "../support/InMemoryProcurementRequestRepository";
import { APP_ORIGIN, createInMemoryEvaluationApiWorld } from "../support/inMemoryEvaluationApiWorld";

type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
const PASSWORD = "correct horse battery";
let world: Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;
let useCase: ProcurementRequestUseCase;
let controller: ProcurementRequestController;
let tenderUseCase: TenderManagementUseCase;
let n = 0;
beforeAll(async () => {
  world = await createInMemoryEvaluationApiWorld();
  tenderUseCase = new TenderManagementUseCase(world.authorize, world.tenders, world.users, world.roles);
  useCase = new ProcurementRequestUseCase(world.authorize, new InMemoryProcurementRequestRepository(), world.users, world.roles, tenderUseCase, generateId);
  controller = new ProcurementRequestController(useCase, world.guard, world.options);
});
afterAll(() => world.dispose());

async function actor(roleName: RoleName) {
  const role = (await world.roles.findByName(roleName))!;
  const email = `${roleName.replace(/\s+/g, "").toLowerCase()}${(n += 1)}@example.com`;
  const user = await world.users.create(User.restore({ userId: generateId(), fullName: "T", email, passwordHash: await world.passwords.hash(PASSWORD), roleId: role.roleId, status: "Active", createdAt: new Date() }));
  const res = await (await import("@/app/api/auth/login/route")).POST(new Request(`${APP_ORIGIN}/api/auth/login`, { method: "POST", headers: { Origin: APP_ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  return { userId: user.userId, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "" };
}
const content = { title: "Library digitisation", description: "Scan and index the archive.", category: "Services", estimatedBudget: 250000 };
const future = new Date(Date.now() + 30 * 86_400_000);

describe("procurement requests", () => {
  it("runs the whole workflow and converts an approved request into a Draft tender owned by the assigned broker", async () => {
    const [admin, broker] = [await actor("Administrator"), await actor("Procurement Broker")];
    const created = await useCase.createRequest({ actingUserId: admin.userId, ...content });
    expect(created.status).toBe("Draft");
    await expect(useCase.submitRequest({ actingUserId: admin.userId, requestId: created.requestId })).rejects.toThrow(/Broker must be assigned/);
    await useCase.assignBroker({ actingUserId: admin.userId, requestId: created.requestId, brokerId: broker.userId });
    expect((await useCase.getRequest({ actingUserId: broker.userId, requestId: created.requestId }).catch(() => "hidden"))).toBe("hidden"); // a Draft is not the broker's yet
    await useCase.submitRequest({ actingUserId: admin.userId, requestId: created.requestId });
    expect((await useCase.listRequests({ actingUserId: broker.userId })).requests.map((r) => r.requestId)).toEqual([created.requestId]);
    await expect(useCase.approveRequest({ actingUserId: broker.userId, requestId: created.requestId })).rejects.toThrow(/not allowed while the request is Submitted/);
    await useCase.startReview({ actingUserId: broker.userId, requestId: created.requestId });
    await useCase.approveRequest({ actingUserId: broker.userId, requestId: created.requestId, note: "Funded" });
    await expect(useCase.convertToTender({ actingUserId: admin.userId, requestId: created.requestId, submissionDeadline: future })).rejects.toThrow(); // only the assigned broker converts
    const done = await useCase.convertToTender({ actingUserId: broker.userId, requestId: created.requestId, submissionDeadline: future, requirements: ["ISO 27001"], evaluationCriteria: ["Price"] });
    expect(done.request.status).toBe("Converted");
    const tender = await world.tenders.findById(done.tenderId);
    expect(tender?.status).toBe("Draft");
    expect(tender?.brokerId).toBe(broker.userId);
    expect(tender?.estimatedBudget).toBe(250000);
    expect(done.request.history.map((h) => h.action)).toEqual(["create", "assign-broker", "submit", "startReview", "approve", "convert"]);
    await expect(useCase.convertToTender({ actingUserId: broker.userId, requestId: created.requestId, submissionDeadline: future })).rejects.toThrow(/not allowed while the request is Converted/);
  });

  it("requires a note to reject or return, lets a returned request be edited again, and refuses edits outside Draft", async () => {
    const [admin, broker] = [await actor("Administrator"), await actor("Procurement Broker")];
    const r = await useCase.createRequest({ actingUserId: admin.userId, ...content, brokerId: broker.userId });
    await useCase.submitRequest({ actingUserId: admin.userId, requestId: r.requestId });
    await expect(useCase.updateRequest({ actingUserId: admin.userId, requestId: r.requestId, changes: { title: "x" } })).rejects.toThrow(/not allowed while the request is Submitted/);
    await useCase.startReview({ actingUserId: broker.userId, requestId: r.requestId });
    await expect(useCase.rejectRequest({ actingUserId: broker.userId, requestId: r.requestId })).rejects.toThrow(/note is required/);
    const back = await useCase.returnForChanges({ actingUserId: broker.userId, requestId: r.requestId, note: "Budget unclear" });
    expect(back.status).toBe("Draft");
    expect(back.decisionNote).toBe("Budget unclear");
    const edited = await useCase.updateRequest({ actingUserId: admin.userId, requestId: r.requestId, changes: { estimatedBudget: 90000 } });
    expect(edited.estimatedBudget).toBe(90000);
    await useCase.submitRequest({ actingUserId: admin.userId, requestId: r.requestId });
    await useCase.startReview({ actingUserId: broker.userId, requestId: r.requestId });
    expect((await useCase.rejectRequest({ actingUserId: broker.userId, requestId: r.requestId, note: "No budget" })).status).toBe("Rejected");
  });

  it("keeps requests private: another broker, suppliers and committee members see nothing, and only an active broker can be assigned", async () => {
    const [admin, broker, other, supplier, committee] = [await actor("Administrator"), await actor("Procurement Broker"), await actor("Procurement Broker"), await actor("Supplier"), await actor("Evaluation Committee")];
    const r = await useCase.createRequest({ actingUserId: admin.userId, ...content, brokerId: broker.userId });
    await useCase.submitRequest({ actingUserId: admin.userId, requestId: r.requestId });
    expect((await useCase.listRequests({ actingUserId: other.userId })).requests).toEqual([]);
    await expect(useCase.getRequest({ actingUserId: other.userId, requestId: r.requestId })).rejects.toThrow(/not found/);
    await expect(useCase.startReview({ actingUserId: other.userId, requestId: r.requestId })).rejects.toThrow(/not found/);
    for (const who of [supplier, committee]) await expect(useCase.listRequests({ actingUserId: who.userId })).rejects.toThrow();
    await expect(useCase.createRequest({ actingUserId: broker.userId, ...content })).rejects.toThrow(); // brokers do not raise requests
    await expect(useCase.assignBroker({ actingUserId: admin.userId, requestId: r.requestId, brokerId: supplier.userId })).rejects.toThrow();
  });

  it("serves the API with session, origin and strict-body checks", async () => {
    const [admin, supplier] = [await actor("Administrator"), await actor("Supplier")];
    const call = (who: { cookie: string } | null, method: string, body?: unknown, origin = APP_ORIGIN) => controller.createRequest(new Request(`${APP_ORIGIN}/api/requests`, { method, headers: { Origin: origin, "Content-Type": "application/json", ...(who ? { Cookie: who.cookie } : {}) }, body: JSON.stringify(body) }));
    expect((await call(admin, "POST", content)).status).toBe(201);
    expect((await call(null, "POST", content)).status).toBe(401);
    expect((await call(supplier, "POST", content)).status).toBe(403);
    expect((await call(admin, "POST", content, "https://evil.example")).status).toBe(403);
    expect((await call(admin, "POST", { ...content, status: "Approved" })).status).toBe(400); // strict: status can never be supplied
    expect((await call(admin, "POST", { ...content, estimatedBudget: -5 })).status).toBe(400);
    const list = await controller.listRequests(new Request(`${APP_ORIGIN}/api/requests?status=Nope`, { headers: { Cookie: admin.cookie } }));
    expect(list.status).toBe(400);
  });
});
