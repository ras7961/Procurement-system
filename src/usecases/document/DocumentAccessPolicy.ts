import { AppError, DocumentChangeNotAllowedException, DocumentNotFoundException, UnauthorizedAccessException } from "@/entities/exceptions";
import { DOCUMENT_ENTITY_TYPES, type DocumentEntityType } from "@/entities/ProcurementDocument";
import type { Permission } from "@/entities/RolePermissionMatrix";
import type { Tender } from "@/entities/Tender";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { ContractMilestoneRepositoryInterface, ContractRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { ProcurementRequestRepositoryInterface } from "@/interfaces/repositories/ProcurementRequestRepositoryInterface";
import { createAwardAccess } from "@/usecases/award/awardAccess";
import { createContractAccess } from "@/usecases/contract/contractAccess";

export type DocumentWriteOperation = "upload" | "version" | "delete";
export interface DocumentCaller { userId: string; roleName: string }

/** The existing bid read rules, asked as a yes/no question (BidSubmissionUseCase.getBid). Documents never re-implement sealed-bid rules. */
export type BidReadOracle = (input: { actingUserId: string; bidId: string }) => Promise<unknown>;

const OPEN_CONTRACT = ["Draft", "Active", "Suspended"];

/**
 * Stage 8: WHO may read or change documents of WHICH entity. Nothing comes from the client except the entity id; the entity, its state
 * and its owner are re-read from storage on every call, and the caller's role/permission from the STORED user (AuthorizeUseCase).
 * No new role or permission exists: each entity type reuses the permission that already governs that entity.
 *
 *  READ     tender      tender:read    Administrator all; Broker own tenders; Supplier Published tenders; Committee counted members.
 *           supplier    supplier:read | supplier:read_own   staff all; a Supplier its own profile only.
 *           bid         the existing bid read rules (BidReadOracle): sealed until Closed, Broker own tender, counted committee, own supplier,
 *                       withdrawn bids hidden from committee. Financial proposals follow the same rule as the bid itself.
 *           evaluation  evaluation:read (entityId = the tenderId)   Administrator, owning Broker, counted committee members.
 *           award       evaluation:read (as awards)   never Suppliers.
 *           contract    contract:read  (contractAccess)   milestone: the milestone's contract.
 *  WRITE    tender      tender:update, owner/Admin, Draft or Published (delete: Draft only).
 *           supplier    supplier:update_own (own profile) or supplier:manage (staff).
 *           bid         bid:submit, the bid's own supplier, bid Submitted, tender Published and before its deadline (the bid-update window).
 *           evaluation  evaluation:manage, counted committee member, tender Closed, no report yet (or an open reevaluation); only the uploader may version/delete.
 *           award       tender:update, owner/Admin, award PendingApproval.
 *           contract    contract:manage, owner/Admin, contract Draft/Active/Suspended (delete: Draft only).
 *           milestone   contract:manage, owner/Admin, contract open and milestone not Completed (delete: contract Draft only).
 *  Anything outside the caller's scope is DocumentNotFoundException (404), identical to "does not exist".
 */
export class DocumentAccessPolicy {
  readonly #awardAccess;
  readonly #contractAccess;

  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly tenders: TenderRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly bids: BidRepositoryInterface,
    private readonly awards: AwardRepositoryInterface,
    private readonly contracts: ContractRepositoryInterface,
    private readonly milestones: ContractMilestoneRepositoryInterface,
    private readonly assignments: CommitteeAssignmentRepositoryInterface,
    private readonly reports: EvaluationReportRepositoryInterface,
    private readonly reevaluations: ReevaluationRepositoryInterface,
    private readonly readBid: BidReadOracle,
    private readonly clock: () => Date = () => new Date(),
    /** Stage 18: procurement requests (supporting documents). Optional so older wiring keeps compiling; without it request documents are never found. */
    private readonly requests?: ProcurementRequestRepositoryInterface,
  ) {
    this.#awardAccess = createAwardAccess(authorization, tenders, assignments);
    this.#contractAccess = createContractAccess(authorization, contracts, suppliers);
  }

  static isEntityType(value: unknown): value is DocumentEntityType {
    return typeof value === "string" && (DOCUMENT_ENTITY_TYPES as readonly string[]).includes(value);
  }

  // ───────────── read ─────────────
  async assertMayRead(actingUserId: unknown, entityType: DocumentEntityType, entityId: unknown): Promise<void> {
    const id = this.#id(entityId);
    switch (entityType) {
      case "tender": return this.#readTender(await this.#authorize(actingUserId, ["tender:read"]), id);
      case "supplier": return this.#readSupplier(await this.#authorize(actingUserId, ["supplier:read", "supplier:read_own"]), id);
      case "bid": return this.#readBid(actingUserId, id);
      case "evaluation": return this.#readEvaluation(await this.#authorize(actingUserId, ["evaluation:read"]), id);
      case "award": return this.#readAward(actingUserId, id);
      case "contract": return this.#readContract(actingUserId, id);
      case "milestone": return this.#readMilestone(actingUserId, id);
      case "request": return this.#readRequest(await this.#authorize(actingUserId, ["tender:create"]), id);
    }
  }

  // ───────────── write ─────────────
  async assertMayWrite(actingUserId: unknown, entityType: DocumentEntityType, entityId: unknown, operation: DocumentWriteOperation, existingUploaderId?: string): Promise<void> {
    const id = this.#id(entityId);
    switch (entityType) {
      case "tender": return this.#writeTender(await this.#authorize(actingUserId, ["tender:update"]), id, operation);
      case "supplier": return this.#writeSupplier(await this.#authorize(actingUserId, ["supplier:manage", "supplier:update_own"]), id);
      case "bid": return this.#writeBid(await this.#authorize(actingUserId, ["bid:submit"]), id);
      case "evaluation": return this.#writeEvaluation(await this.#authorize(actingUserId, ["evaluation:manage"]), id, operation, existingUploaderId);
      case "award": return this.#writeAward(await this.#authorize(actingUserId, ["tender:update"]), id);
      case "contract": return this.#writeContract(actingUserId, id, operation);
      case "milestone": return this.#writeMilestone(actingUserId, id, operation, existingUploaderId);
      case "request": return this.#writeRequest(await this.#authorize(actingUserId, ["tender:create"]), id);
    }
  }

  // ───────────── helpers ─────────────
  #id(value: unknown): string {
    if (typeof value !== "string" || !/^\S{1,100}$/.test(value)) throw new DocumentNotFoundException();
    return value;
  }

  /** The first permission the STORED role holds, and which one matched (staff vs own-profile). */
  async #authorize(actingUserId: unknown, permissions: readonly Permission[]): Promise<DocumentCaller & { permission: Permission }> {
    if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
    let refusal: unknown = new UnauthorizedAccessException();
    for (const permission of permissions) {
      try {
        const granted = await this.authorization.execute({ userId: actingUserId, permission });
        return { userId: granted.user.userId, roleName: granted.user.roleName, permission };
      } catch (error) {
        if (error instanceof UnauthorizedAccessException) { refusal = error; continue; }
        throw error;
      }
    }
    throw refusal;
  }

  async #tender(tenderId: string): Promise<Tender> {
    const tender = await this.tenders.findById(tenderId);
    if (tender === null) throw new DocumentNotFoundException();
    return tender;
  }
  async #isCounted(userId: string, tenderId: string): Promise<boolean> {
    return (await this.assignments.findByTenderAndEvaluator(tenderId, userId))?.isCounted === true;
  }
  #ownerOrAdmin(who: DocumentCaller, tender: Tender): boolean {
    return who.roleName === "Administrator" || (who.roleName === "Procurement Broker" && tender.brokerId === who.userId);
  }

  async #readTender(who: DocumentCaller, tenderId: string): Promise<void> {
    const tender = await this.#tender(tenderId);
    if (this.#ownerOrAdmin(who, tender)) return;
    if (who.roleName === "Supplier" && tender.status === "Published") return;
    if (who.roleName === "Evaluation Committee" && (await this.#isCounted(who.userId, tenderId))) return;
    throw new DocumentNotFoundException();
  }

  /** A request is visible to Administrators and to its assigned Broker once submitted (the same rule as the request itself). */
  async #readRequest(who: DocumentCaller, requestId: string): Promise<void> {
    const request = this.requests ? await this.requests.findById(requestId) : null;
    if (request === null) throw new DocumentNotFoundException();
    if (who.roleName === "Administrator" || (who.roleName === "Procurement Broker" && request.brokerId === who.userId && request.status !== "Draft")) return;
    throw new DocumentNotFoundException();
  }

  /** Only an Administrator attaches or removes request documents, and only while the request is a Draft (a returned request is a Draft again). */
  async #writeRequest(who: DocumentCaller, requestId: string): Promise<void> {
    const request = this.requests ? await this.requests.findById(requestId) : null;
    if (request === null || who.roleName !== "Administrator") throw new DocumentNotFoundException();
    if (request.status !== "Draft") throw new DocumentChangeNotAllowedException("request documents can only be changed while the request is a Draft");
  }

  async #readSupplier(who: DocumentCaller & { permission: Permission }, supplierId: string): Promise<void> {
    const supplier = await this.suppliers.findById(supplierId);
    if (supplier === null) throw new DocumentNotFoundException();
    if (who.permission === "supplier:read" && (who.roleName === "Administrator" || who.roleName === "Procurement Broker")) return;
    if (who.permission === "supplier:read_own" && who.roleName === "Supplier" && supplier.userId === who.userId) return;
    throw new DocumentNotFoundException();
  }

  async #readBid(actingUserId: unknown, bidId: string): Promise<void> {
    if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
    try {
      await this.readBid({ actingUserId, bidId });
    } catch (error) {
      // Not allowed, sealed, withdrawn-for-committee, not found: all the same answer. Only real faults (5xx, unknown) pass through.
      if (error instanceof AppError && error.httpStatus < 500) throw new DocumentNotFoundException();
      throw error;
    }
  }

  async #readEvaluation(who: DocumentCaller, tenderId: string): Promise<void> {
    const tender = await this.#tender(tenderId);
    if (this.#ownerOrAdmin(who, tender)) return;
    if (who.roleName === "Evaluation Committee" && (await this.#isCounted(who.userId, tenderId))) return;
    throw new DocumentNotFoundException();
  }

  async #readAward(actingUserId: unknown, awardId: string): Promise<void> {
    const who = await this.#awardAccess.reader(actingUserId);
    const award = await this.awards.findById(awardId);
    if (award === null || !(await this.#awardAccess.mayRead(who, award))) throw new DocumentNotFoundException();
  }

  async #readContract(actingUserId: unknown, contractId: string): Promise<void> {
    const who = await this.#contractAccess.caller(actingUserId, "contract:read");
    await this.#contractAccess.load(contractId, who, "read").catch(this.#asNotFound);
  }

  async #readMilestone(actingUserId: unknown, milestoneId: string): Promise<void> {
    const who = await this.#contractAccess.caller(actingUserId, "contract:read");
    const milestone = await this.milestones.findById(milestoneId);
    if (milestone === null) throw new DocumentNotFoundException();
    await this.#contractAccess.load(milestone.contractId, who, "read").catch(this.#asNotFound);
  }

  readonly #asNotFound = (error: unknown): never => {
    if (error instanceof AppError && error.httpStatus < 500 && error.httpStatus !== 401 && error.httpStatus !== 403) throw new DocumentNotFoundException();
    throw error;
  };

  async #writeTender(who: DocumentCaller, tenderId: string, operation: DocumentWriteOperation): Promise<void> {
    const tender = await this.#tender(tenderId);
    if (!this.#ownerOrAdmin(who, tender)) throw new DocumentNotFoundException();
    const allowed = operation === "delete" ? ["Draft"] : ["Draft", "Published"];
    if (!allowed.includes(tender.status)) throw new DocumentChangeNotAllowedException(operation === "delete" ? "tender documents can only be deleted while the tender is a Draft; upload a new version instead" : `the tender is ${tender.status}`);
  }

  async #writeSupplier(who: DocumentCaller & { permission: Permission }, supplierId: string): Promise<void> {
    const supplier = await this.suppliers.findById(supplierId);
    if (supplier === null) throw new DocumentNotFoundException();
    if (who.permission === "supplier:manage" && (who.roleName === "Administrator" || who.roleName === "Procurement Broker")) return;
    if (who.permission === "supplier:update_own" && who.roleName === "Supplier" && supplier.userId === who.userId) return;
    throw new DocumentNotFoundException();
  }

  async #writeBid(who: DocumentCaller, bidId: string): Promise<void> {
    if (who.roleName !== "Supplier") throw new UnauthorizedAccessException();
    const supplier = await this.suppliers.findByUserId(who.userId);
    const bid = await this.bids.findById(bidId);
    if (supplier === null || bid === null || bid.supplierId !== supplier.supplierId) throw new DocumentNotFoundException();
    const tender = await this.tenders.findById(bid.tenderId);
    if (bid.status !== "Submitted") throw new DocumentChangeNotAllowedException("the bid is no longer open for changes");
    if (tender === null || tender.status !== "Published" || !tender.isOpenForSubmissions(this.clock())) throw new DocumentChangeNotAllowedException("the bid submission period has ended; bid documents are now fixed");
  }

  async #writeEvaluation(who: DocumentCaller, tenderId: string, operation: DocumentWriteOperation, existingUploaderId?: string): Promise<void> {
    if (who.roleName !== "Evaluation Committee") throw new UnauthorizedAccessException();
    const tender = await this.#tender(tenderId);
    if (!(await this.#isCounted(who.userId, tenderId))) throw new DocumentNotFoundException();
    if (operation !== "upload" && existingUploaderId !== undefined && existingUploaderId !== who.userId) throw new UnauthorizedAccessException();
    if (tender.status !== "Closed") throw new DocumentChangeNotAllowedException("evaluation documents can only be changed while the tender is Closed and under evaluation");
    const report = await this.reports.findByTenderId(tenderId);
    if (report !== null && (await this.reevaluations.findOpenByTenderId(tenderId)) === null) throw new DocumentChangeNotAllowedException("the evaluation report has been submitted; evaluation documents are now fixed");
  }

  async #writeAward(who: DocumentCaller, awardId: string): Promise<void> {
    const award = await this.awards.findById(awardId);
    if (award === null) throw new DocumentNotFoundException();
    const tender = await this.tenders.findById(award.tenderId);
    if (tender === null || !this.#ownerOrAdmin(who, tender)) throw new DocumentNotFoundException();
    if (award.status !== "PendingApproval") throw new DocumentChangeNotAllowedException("the award has been decided; award documents are now fixed");
  }

  async #writeContract(actingUserId: unknown, contractId: string, operation: DocumentWriteOperation): Promise<void> {
    const who = await this.#contractAccess.caller(actingUserId, "contract:manage");
    const contract = await this.#contractAccess.load(contractId, who, "manage").catch(this.#asNotFound);
    this.#assertContractOpen(contract.status, operation);
  }

  async #writeMilestone(actingUserId: unknown, milestoneId: string, operation: DocumentWriteOperation, existingUploaderId?: string): Promise<void> {
    // The contracted Supplier attaches its own delivery evidence (contract:read, own contract only) while the milestone is In Progress and
    // before the deliverable is submitted; it cannot delete, or replace someone else's file. Staff (contract:manage) are unchanged.
    const reader = await this.#contractAccess.caller(actingUserId, "contract:read");
    if (reader.roleName === "Supplier") {
      const own = await this.milestones.findById(milestoneId);
      if (own === null) throw new DocumentNotFoundException();
      const contract = await this.#contractAccess.load(own.contractId, reader, "read").catch(this.#asNotFound);
      this.#assertContractOpen(contract.status, operation);
      if (own.status !== "In Progress" || own.toProps().deliverableSubmittedAt !== null) throw new DocumentChangeNotAllowedException("delivery documents can be attached only while the milestone is in progress and before the deliverable is submitted");
      if (operation === "delete" || (operation === "version" && existingUploaderId !== reader.userId)) throw new DocumentChangeNotAllowedException("a supplier cannot delete delivery documents or replace another user's file");
      return;
    }
    const who = await this.#contractAccess.caller(actingUserId, "contract:manage");
    const milestone = await this.milestones.findById(milestoneId);
    if (milestone === null) throw new DocumentNotFoundException();
    const contract = await this.#contractAccess.load(milestone.contractId, who, "manage").catch(this.#asNotFound);
    this.#assertContractOpen(contract.status, operation);
    if (milestone.status === "Completed") throw new DocumentChangeNotAllowedException("the milestone is completed; its documents are now fixed");
  }

  #assertContractOpen(status: string, operation: DocumentWriteOperation): void {
    if (!OPEN_CONTRACT.includes(status)) throw new DocumentChangeNotAllowedException(`the contract is ${status}; its documents are now fixed`);
    if (operation === "delete" && status !== "Draft") throw new DocumentChangeNotAllowedException("documents of a started contract cannot be deleted; upload a new version instead");
  }
}
