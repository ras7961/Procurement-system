import { ProcurementRequest, readNote, type ProcurementRequestProps, type RequestStatus, type RequestStep } from "@/entities/ProcurementRequest";
import { InvalidProcurementRequestException, ProcurementRequestNotFoundException, UnauthorizedAccessException } from "@/entities/exceptions";
import { normalizeRequestPaging, type ProcurementRequestRepositoryInterface } from "@/interfaces/repositories/ProcurementRequestRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { TenderManagementUseCase } from "@/usecases/tender/TenderManagementUseCase";

type Caller = { userId: string; roleName: string };
export type RequestDto = ProcurementRequestProps;

/**
 * Stage 18 — procurement requests (before a tender exists).
 *
 * Who may do what (roles are the existing four; no permission or role was added, the existing `tender:create` gates entry):
 *   Administrator (the organisation's representative): create, edit a Draft, name the responsible broker, submit, cancel. Sees every request.
 *   Procurement Broker: only for requests ASSIGNED TO THEM and already submitted: start review, approve, reject, return for changes, convert to a tender.
 *   Suppliers and Committee members: refused. Anything out of scope looks like "not found".
 * Converting creates a DRAFT tender (through TenderManagementUseCase, so every tender rule applies) owned by the assigned broker.
 */
export class ProcurementRequestUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly requests: ProcurementRequestRepositoryInterface,
    private readonly users: UserRepositoryInterface,
    private readonly roles: RoleRepositoryInterface,
    private readonly tenders: TenderManagementUseCase,
    private readonly newId: () => string,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async createRequest(input: { actingUserId: string; brokerId?: string | null } & Record<string, unknown>): Promise<RequestDto> {
    const who = await this.caller(input.actingUserId, "Administrator");
    const brokerId = input.brokerId ? await this.activeBroker(input.brokerId) : null;
    return (await this.requests.create(ProcurementRequest.create({ ...input, requestId: this.newId(), requestedBy: who.userId, brokerId, now: this.clock() }))).toProps();
  }

  async updateRequest(input: { actingUserId: string; requestId: string; changes: Record<string, unknown> }): Promise<RequestDto> {
    const who = await this.caller(input.actingUserId, "Administrator");
    const request = await this.load(input.requestId, who);
    const version = request.version;
    request.edit(input.changes, who.userId, this.clock());
    return (await this.requests.update(request, { expectedVersion: version })).toProps();
  }

  async assignBroker(input: { actingUserId: string; requestId: string; brokerId: unknown }): Promise<RequestDto> {
    const who = await this.caller(input.actingUserId, "Administrator");
    const request = await this.load(input.requestId, who);
    const brokerId = await this.activeBroker(input.brokerId);
    const version = request.version;
    request.assignBroker(brokerId, who.userId, this.clock());
    return (await this.requests.update(request, { expectedVersion: version })).toProps();
  }

  submitRequest(input: { actingUserId: string; requestId: string }) { return this.stepAs("Administrator", "submit", input); }
  cancelRequest(input: { actingUserId: string; requestId: string }) { return this.stepAs("Administrator", "cancel", input); }
  startReview(input: { actingUserId: string; requestId: string }) { return this.stepAs("Procurement Broker", "startReview", input); }
  approveRequest(input: { actingUserId: string; requestId: string; note?: unknown }) { return this.stepAs("Procurement Broker", "approve", input); }
  rejectRequest(input: { actingUserId: string; requestId: string; note?: unknown }) { return this.stepAs("Procurement Broker", "reject", input); }
  returnForChanges(input: { actingUserId: string; requestId: string; note?: unknown }) { return this.stepAs("Procurement Broker", "returnForChanges", input); }

  /** Approved -> Converted: creates a Draft tender from the request. The deadline, requirements and criteria are supplied now (a request does not hold them). */
  async convertToTender(input: { actingUserId: string; requestId: string; submissionDeadline: Date; requirements?: readonly string[]; evaluationCriteria?: readonly string[] }): Promise<{ request: RequestDto; tenderId: string }> {
    const who = await this.caller(input.actingUserId, "Procurement Broker");
    const request = await this.load(input.requestId, who);
    if (request.status !== "Approved") request.step("convert", who.userId, this.clock()); // throws the standard status error
    const tender = await this.tenders.createTender({
      actingUserId: who.userId, title: request.title, description: request.description, category: request.category, estimatedBudget: request.estimatedBudget,
      requirements: input.requirements, evaluationCriteria: input.evaluationCriteria, submissionDeadline: input.submissionDeadline, brokerId: who.userId,
    });
    const version = request.version;
    request.step("convert", who.userId, this.clock(), null, tender.tenderId);
    return { request: (await this.requests.update(request, { expectedVersion: version })).toProps(), tenderId: tender.tenderId };
  }

  async getRequest(input: { actingUserId: string; requestId: string }): Promise<RequestDto> {
    const who = await this.reader(input.actingUserId);
    return (await this.load(input.requestId, who)).toProps();
  }

  async listRequests(input: { actingUserId: string; status?: RequestStatus; limit?: number; skip?: number }): Promise<{ requests: RequestDto[] }> {
    const who = await this.reader(input.actingUserId);
    const { limit, skip } = normalizeRequestPaging(input);
    const scope = who.roleName === "Administrator" ? {} : { brokerId: who.userId };
    const rows = await this.requests.findAll({ ...scope, status: input.status, limit, skip });
    return { requests: rows.filter((r) => this.mayRead(who, r)).map((r) => r.toProps()) };
  }

  // ───────────── internals ─────────────
  private async stepAs(role: "Administrator" | "Procurement Broker", step: RequestStep, input: { actingUserId: string; requestId: string; note?: unknown }): Promise<RequestDto> {
    const who = await this.caller(input.actingUserId, role);
    const request = await this.load(input.requestId, who);
    const issues: string[] = [];
    const note = readNote(input.note, step === "reject" || step === "returnForChanges", issues);
    if (issues.length > 0) throw new InvalidProcurementRequestException(issues);
    const version = request.version;
    request.step(step, who.userId, this.clock(), note);
    return (await this.requests.update(request, { expectedVersion: version })).toProps();
  }

  /** Entry: `tender:create` (held only by Administrators and Brokers) and exactly the role this operation is for. */
  private async caller(actingUserId: unknown, role: "Administrator" | "Procurement Broker"): Promise<Caller> {
    const who = await this.reader(actingUserId);
    if (who.roleName !== role) throw new UnauthorizedAccessException();
    return who;
  }
  private async reader(actingUserId: unknown): Promise<Caller> {
    const granted = await this.authorization.execute({ userId: actingUserId as string, permission: "tender:create" });
    const { userId, roleName } = granted.user;
    if (roleName !== "Administrator" && roleName !== "Procurement Broker") throw new UnauthorizedAccessException();
    return { userId, roleName };
  }
  private mayRead(who: Caller, r: ProcurementRequest): boolean {
    return who.roleName === "Administrator" || (r.brokerId === who.userId && r.status !== "Draft");
  }
  private async load(requestId: unknown, who: Caller): Promise<ProcurementRequest> {
    if (typeof requestId !== "string" || requestId.trim() === "") throw new ProcurementRequestNotFoundException();
    const request = await this.requests.findById(requestId);
    if (request === null || !this.mayRead(who, request)) throw new ProcurementRequestNotFoundException();
    return request;
  }
  private async activeBroker(brokerId: unknown): Promise<string> {
    const user = typeof brokerId === "string" ? await this.users.findById(brokerId) : null;
    const role = user ? await this.roles.findById(user.roleId) : null;
    if (!user || user.status !== "Active" || role?.roleName !== "Procurement Broker") throw new InvalidProcurementRequestException(["brokerId must identify an active Procurement Broker"]);
    return user.userId;
  }
}
