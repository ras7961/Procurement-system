import type { ProcurementRequestUseCase } from "@/usecases/request/ProcurementRequestUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parseAssignBroker, parseConvertRequest, parseCreateRequest, parseRequestListQuery, parseRequestNote, parseUpdateRequest } from "./procurementRequestRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.ProcurementRequestController (Stage 18). Entry needs `tender:create` (Administrators and Brokers only); the use case then applies
 * the role rules (Administrator raises, assigned Broker reviews). The acting user comes from the session only; bodies are strict.
 */
export class ProcurementRequestController {
  constructor(private readonly requests: ProcurementRequestUseCase, private readonly guard: AuthorizationGuard, private readonly options: TenderControllerOptions) {}

  createRequest(request: Request) { return this.#write(request, "createRequest", async (u) => successResponse(201, { request: await this.requests.createRequest({ actingUserId: u, ...parseCreateRequest(await readJsonObject(request)) }) }, "Procurement request created.")); }
  listRequests(request: Request) { return this.#read(request, "listRequests", async (u) => successResponse(200, await this.requests.listRequests({ actingUserId: u, ...parseRequestListQuery(new URL(request.url).searchParams) }), "Procurement requests retrieved.")); }
  getRequest(request: Request, requestId: string) { return this.#read(request, "getRequest", async (u) => successResponse(200, { request: await this.requests.getRequest({ actingUserId: u, requestId }) }, "Procurement request retrieved.")); }
  updateRequest(request: Request, requestId: string) { return this.#write(request, "updateRequest", async (u) => successResponse(200, { request: await this.requests.updateRequest({ actingUserId: u, requestId, changes: parseUpdateRequest(await readJsonObject(request)) }) }, "Procurement request updated.")); }
  assignBroker(request: Request, requestId: string) { return this.#write(request, "assignRequestBroker", async (u) => successResponse(200, { request: await this.requests.assignBroker({ actingUserId: u, requestId, ...parseAssignBroker(await readJsonObject(request)) }) }, "Broker assigned.")); }
  submitRequest(request: Request, requestId: string) { return this.#noBody(request, "submitRequest", (u) => this.requests.submitRequest({ actingUserId: u, requestId }), "Request submitted."); }
  cancelRequest(request: Request, requestId: string) { return this.#noBody(request, "cancelRequest", (u) => this.requests.cancelRequest({ actingUserId: u, requestId }), "Request cancelled."); }
  startReview(request: Request, requestId: string) { return this.#noBody(request, "startRequestReview", (u) => this.requests.startReview({ actingUserId: u, requestId }), "Review started."); }
  approveRequest(request: Request, requestId: string) { return this.#withNote(request, "approveRequest", (u, note) => this.requests.approveRequest({ actingUserId: u, requestId, note }), "Request approved."); }
  rejectRequest(request: Request, requestId: string) { return this.#withNote(request, "rejectRequest", (u, note) => this.requests.rejectRequest({ actingUserId: u, requestId, note }), "Request rejected."); }
  returnRequest(request: Request, requestId: string) { return this.#withNote(request, "returnRequest", (u, note) => this.requests.returnForChanges({ actingUserId: u, requestId, note }), "Request returned for changes."); }
  convertRequest(request: Request, requestId: string) {
    return this.#write(request, "convertRequest", async (u) => successResponse(201, await this.requests.convertToTender({ actingUserId: u, requestId, ...parseConvertRequest(await readJsonObject(request)) }), "A Draft tender was created from the request."));
  }

  #noBody(request: Request, name: string, run: (u: string) => Promise<unknown>, message: string) {
    return this.#write(request, name, async (u) => { await readJsonObject(request).catch(() => ({})); return successResponse(200, { request: await run(u) }, message); });
  }
  #withNote(request: Request, name: string, run: (u: string, note: string | undefined) => Promise<unknown>, message: string) {
    return this.#write(request, name, async (u) => successResponse(200, { request: await run(u, parseRequestNote(await readJsonObject(request)).note) }, message));
  }
  #write(request: Request, name: string, run: (userId: string) => Promise<Response>) { return this.#run(request, name, true, run); }
  #read(request: Request, name: string, run: (userId: string) => Promise<Response>) { return this.#run(request, name, false, run); }
  async #run(request: Request, name: string, stateChanging: boolean, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      if (stateChanging) assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.require(request, "tender:create");
      return await run(caller.user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
