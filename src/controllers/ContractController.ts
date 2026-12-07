import type { ContractDocumentUseCase } from "@/usecases/contract/ContractDocumentUseCase";
import type { CreateContractFromAwardUseCase } from "@/usecases/contract/CreateContractFromAwardUseCase";
import type { ContractAdministrationUseCase } from "@/usecases/contract/ContractAdministrationUseCase";
import type { SupplierPerformanceUseCase } from "@/usecases/performance/SupplierPerformanceUseCase";
import { contentDisposition } from "./DocumentController";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import {
  parseAmendment, parseContractListQuery, parseCreateContract, parseMilestoneCreate, parseMilestoneProgress, parseMilestoneUpdate,
  parsePerformance, parseStatusChange, parseUpdateContract,
} from "./contractRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.ContractController (ODD) — contracts, amendments, milestones and supplier performance.
 * Writes need `contract:manage`, reads `contract:read` (no new permission). The acting user comes from the session only; bodies are
 * strict, so ownership, status, version, score totals and history can never be supplied by a client. Contracts are created ONLY from an approved award
 * (POST /api/contracts takes `awardId` plus the terms; the supplier and bid come from the stored award). There is no endpoint that
 * creates a contract from an evaluation, report or AI analysis, and none that records a payment.
 */
export class ContractController {
  constructor(
    private readonly contracts: ContractAdministrationUseCase,
    private readonly performance: SupplierPerformanceUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
    private readonly createFromAward: CreateContractFromAwardUseCase,
    private readonly contractDocument?: ContractDocumentUseCase,
  ) {}

  /** GET /api/contracts/[id]/pdf — the contract as a PDF download. Same visibility as reading the contract; nothing is changed or cached. */
  downloadContractPdf(request: Request, contractId: string) {
    return this.#read(request, "downloadContractPdf", async (u) => {
      if (!this.contractDocument) throw new Error("contract document service is not configured");
      const file = await this.contractDocument.execute({ actingUserId: u, contractId });
      return new Response(file.bytes as BodyInit, { status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition(file.filename), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
    });
  }

  createContract(request: Request) {
    return this.#write(request, "createContract", async (u) => {
      const { contract, created } = await this.createFromAward.execute({ actingUserId: u, ...parseCreateContract(await readJsonObject(request)) });
      return created ? successResponse(201, { contract }, "Contract created from the approved award.") : successResponse(200, { contract }, "Contract already created for this award.");
    });
  }
  listContracts(request: Request) {
    return this.#read(request, "listContracts", async (u) => successResponse(200, await this.contracts.listContracts({ actingUserId: u, ...parseContractListQuery(new URL(request.url).searchParams) }), "Contracts retrieved."));
  }
  getContract(request: Request, contractId: string) {
    return this.#read(request, "getContract", async (u) => successResponse(200, { contract: await this.contracts.getContract({ actingUserId: u, contractId }) }, "Contract retrieved."));
  }
  updateContract(request: Request, contractId: string) {
    return this.#write(request, "updateContract", async (u) => successResponse(200, { contract: await this.contracts.updateContract({ actingUserId: u, contractId, changes: parseUpdateContract(await readJsonObject(request)) }) }, "Contract updated."));
  }
  changeStatus(request: Request, contractId: string) {
    return this.#write(request, "changeContractStatus", async (u) => successResponse(200, { contract: await this.contracts.changeStatus({ actingUserId: u, contractId, ...parseStatusChange(await readJsonObject(request)) }) }, "Contract status updated."));
  }
  getSummary(request: Request, contractId: string) {
    return this.#read(request, "getContractSummary", async (u) => successResponse(200, await this.contracts.getContractSummary({ actingUserId: u, contractId }), "Contract summary retrieved."));
  }
  recordAmendment(request: Request, contractId: string) {
    return this.#write(request, "recordAmendment", async (u) => successResponse(201, await this.contracts.recordAmendment({ actingUserId: u, contractId, ...parseAmendment(await readJsonObject(request)) }), "Amendment recorded."));
  }
  listAmendments(request: Request, contractId: string) {
    return this.#read(request, "listAmendments", async (u) => successResponse(200, await this.contracts.listAmendments({ actingUserId: u, contractId }), "Amendments retrieved."));
  }
  createMilestone(request: Request, contractId: string) {
    return this.#write(request, "createMilestone", async (u) => successResponse(201, { milestone: await this.contracts.createMilestone({ actingUserId: u, contractId, ...parseMilestoneCreate(await readJsonObject(request)) }) }, "Milestone created."));
  }
  listMilestones(request: Request, contractId: string) {
    return this.#read(request, "listMilestones", async (u) => successResponse(200, await this.contracts.listMilestones({ actingUserId: u, contractId }), "Milestones retrieved."));
  }
  getMilestone(request: Request, contractId: string, milestoneId: string) {
    return this.#read(request, "getMilestone", async (u) => successResponse(200, { milestone: await this.contracts.getMilestone({ actingUserId: u, contractId, milestoneId }) }, "Milestone retrieved."));
  }
  updateMilestone(request: Request, contractId: string, milestoneId: string) {
    return this.#write(request, "updateMilestone", async (u) => successResponse(200, { milestone: await this.contracts.updateMilestone({ actingUserId: u, contractId, milestoneId, changes: parseMilestoneUpdate(await readJsonObject(request)) }) }, "Milestone updated."));
  }
  /** Permission is `contract:read` here: the use case limits a Supplier to start / submit-deliverable on its own contract; verify, approve and reject need `contract:manage`. */
  progressMilestone(request: Request, contractId: string, milestoneId: string) {
    return this.#run(request, "progressMilestone", "contract:read", true, async (u) => successResponse(200, { milestone: await this.contracts.progressMilestone({ actingUserId: u, contractId, milestoneId, ...parseMilestoneProgress(await readJsonObject(request)) }) }, "Milestone updated."));
  }
  getOverdueMilestones(request: Request) {
    return this.#read(request, "getOverdueMilestones", async (u) => successResponse(200, await this.contracts.getOverdueMilestones({ actingUserId: u }), "Overdue milestones retrieved."));
  }

  createPerformance(request: Request, contractId: string) {
    return this.#write(request, "createPerformance", async (u) => successResponse(201, { record: await this.performance.createRecord({ actingUserId: u, contractId, changes: parsePerformance(await readJsonObject(request)) }) }, "Performance record created."));
  }
  listPerformance(request: Request, contractId: string) {
    return this.#read(request, "listPerformance", async (u) => successResponse(200, await this.performance.listForContract({ actingUserId: u, contractId }), "Performance records retrieved."));
  }
  getPerformance(request: Request, contractId: string, performanceId: string) {
    return this.#read(request, "getPerformance", async (u) => successResponse(200, { record: await this.performance.getRecord({ actingUserId: u, contractId, performanceId }) }, "Performance record retrieved."));
  }
  updatePerformance(request: Request, contractId: string, performanceId: string) {
    return this.#write(request, "updatePerformance", async (u) => successResponse(200, { record: await this.performance.updateRecord({ actingUserId: u, contractId, performanceId, changes: parsePerformance(await readJsonObject(request)) }) }, "Performance record updated."));
  }
  completePerformance(request: Request, contractId: string, performanceId: string) {
    return this.#write(request, "completePerformance", async (u) => {
      await readJsonObject(request).catch(() => ({})); // no body is needed; tolerate an empty one
      return successResponse(200, { record: await this.performance.completeRecord({ actingUserId: u, contractId, performanceId }) }, "Performance record completed.");
    });
  }
  getSupplierPerformance(request: Request, supplierId: string) {
    return this.#read(request, "getSupplierPerformance", async (u) => successResponse(200, await this.performance.getSupplierHistory({ actingUserId: u, supplierId }), "Supplier performance retrieved."));
  }

  #write(request: Request, name: string, run: (userId: string) => Promise<Response>) {
    return this.#run(request, name, "contract:manage", true, run);
  }
  #read(request: Request, name: string, run: (userId: string) => Promise<Response>) {
    return this.#run(request, name, "contract:read", false, run);
  }
  async #run(request: Request, name: string, permission: "contract:manage" | "contract:read", stateChanging: boolean, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      if (stateChanging) assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAny(request, [permission]);
      return await run(caller.user.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
