import type { AuditPlan } from "./auditing";
import type { AIAnalysisController } from "./AIAnalysisController";
import type { AuthenticationController } from "./AuthenticationController";
import type { AwardAuthorityController } from "./AwardAuthorityController";
import type { AwardController } from "./AwardController";
import type { BidController } from "./BidController";
import type { CommitteeAssignmentController } from "./CommitteeAssignmentController";
import type { AssistantController } from "./AssistantController";
import type { ComplianceMatrixController } from "./ComplianceMatrixController";
import type { ProcurementRequestController } from "./ProcurementRequestController";
import type { ContractController } from "./ContractController";
import type { DocumentController } from "./DocumentController";
import type { EvaluationController } from "./EvaluationController";
import type { SupplierController } from "./SupplierController";
import type { TenderController } from "./TenderController";
import type { UserManagementController } from "./UserManagementController";

/**
 * Stage 13: WHICH controller methods are audited, and under what action name. Only state changes and a few sensitive actions
 * (sign-in, document download, AI analysis) are listed: ordinary reads are not. Where an id comes from a path argument it is read from
 * there; for a create it is read from the response. Add a method here to audit it.
 */
export const authenticationAuditPlan: AuditPlan<AuthenticationController> = {
  register: { action: "auth.register", entityType: "user", idFrom: "user.userId" },
  login: { action: "auth.login", entityType: "user", actorFromResponse: true, idFrom: "user.userId" },
  logout: { action: "auth.logout", entityType: "user" },
  changePassword: { action: "auth.change_password", entityType: "user" },
};
export const userAuditPlan: AuditPlan<UserManagementController> = {
  create: { action: "user.create", entityType: "user", idFrom: "user.userId", detailsFrom: { roleName: "user.roleName" } },
  changeStatus: { action: "user.change_status", entityType: "user", idArg: 0, detailsFrom: { status: "user.status" } },
  updateProfile: { action: "user.update_profile", entityType: "user", idArg: 0 },
  resetPassword: { action: "user.reset_password", entityType: "user", idArg: 0 },
};
export const tenderAuditPlan: AuditPlan<TenderController> = {
  createTender: { action: "tender.create", entityType: "tender", idFrom: "tender.tenderId" },
  updateTender: { action: "tender.update", entityType: "tender", idArg: 0 },
  publishTender: { action: "tender.publish", entityType: "tender", idArg: 0 },
  closeTender: { action: "tender.close", entityType: "tender", idArg: 0 },
  cancelTender: { action: "tender.cancel", entityType: "tender", idArg: 0 },
  deleteDraftTender: { action: "tender.delete_draft", entityType: "tender", idArg: 0 },
};
export const bidAuditPlan: AuditPlan<BidController> = {
  submitBid: { action: "bid.submit", entityType: "bid", idFrom: "bid.bidId" },
  updateBid: { action: "bid.update", entityType: "bid", idArg: 0 },
  withdrawBid: { action: "bid.withdraw", entityType: "bid", idArg: 0 },
};
export const supplierAuditPlan: AuditPlan<SupplierController> = {
  registerSupplier: { action: "supplier.register", entityType: "supplier", idFrom: "supplier.supplierId" },
  updateSupplier: { action: "supplier.update", entityType: "supplier", idArg: 0 },
  verifySupplier: { action: "supplier.verify", entityType: "supplier", idArg: 0 },
};
export const awardAuditPlan: AuditPlan<AwardController> = {
  approve: { action: "award.approve", entityType: "award", idArg: 0 },
  reject: { action: "award.reject", entityType: "award", idArg: 0 },
  returnForReevaluation: { action: "award.return", entityType: "award", idArg: 0 },
};
export const awardAuthorityAuditPlan: AuditPlan<AwardAuthorityController> = {
  assignAuthority: { action: "award_authority.assign", entityType: "award_authority", idFrom: "authority.authorityId" },
  revokeAuthority: { action: "award_authority.revoke", entityType: "award_authority", idArg: 0 },
};
export const assistantAuditPlan: AuditPlan<AssistantController> = {
  ask: { action: "assistant.ask", entityType: "assistant" },
  clearHistory: { action: "assistant.clear_history", entityType: "assistant" },
  feedback: { action: "assistant.feedback", entityType: "assistant" },
};
export const complianceMatrixAuditPlan: AuditPlan<ComplianceMatrixController> = {
  saveReview: { action: "compliance_review.save", entityType: "bid", idArg: 0 },
};
export const procurementRequestAuditPlan: AuditPlan<ProcurementRequestController> = {
  createRequest: { action: "procurement_request.create", entityType: "procurement_request", idFrom: "request.requestId" },
  updateRequest: { action: "procurement_request.update", entityType: "procurement_request", idArg: 0 },
  assignBroker: { action: "procurement_request.assign_broker", entityType: "procurement_request", idArg: 0 },
  submitRequest: { action: "procurement_request.submit", entityType: "procurement_request", idArg: 0 },
  cancelRequest: { action: "procurement_request.cancel", entityType: "procurement_request", idArg: 0 },
  startReview: { action: "procurement_request.start_review", entityType: "procurement_request", idArg: 0 },
  approveRequest: { action: "procurement_request.approve", entityType: "procurement_request", idArg: 0 },
  rejectRequest: { action: "procurement_request.reject", entityType: "procurement_request", idArg: 0 },
  returnRequest: { action: "procurement_request.return", entityType: "procurement_request", idArg: 0 },
  convertRequest: { action: "procurement_request.convert", entityType: "procurement_request", idArg: 0, detailsFrom: { tenderId: "tenderId" } },
};
export const contractAuditPlan: AuditPlan<ContractController> = {
  createContract: { action: "contract.create", entityType: "contract", idFrom: "contract.contractId" },
  updateContract: { action: "contract.update", entityType: "contract", idArg: 0 },
  changeStatus: { action: "contract.change_status", entityType: "contract", idArg: 0, detailsFrom: { status: "contract.status" } },
  recordAmendment: { action: "contract.amend", entityType: "contract", idArg: 0 },
  createMilestone: { action: "milestone.create", entityType: "contract", idArg: 0 },
  updateMilestone: { action: "milestone.update", entityType: "milestone", idArg: 1 },
  progressMilestone: { action: "milestone.progress", entityType: "milestone", idArg: 1, detailsFrom: { status: "milestone.status" } },
  createPerformance: { action: "performance.create", entityType: "contract", idArg: 0 },
  updatePerformance: { action: "performance.update", entityType: "contract", idArg: 0 },
  completePerformance: { action: "performance.complete", entityType: "contract", idArg: 0 },
};
export const documentAuditPlan: AuditPlan<DocumentController> = {
  upload: { action: "document.upload", entityType: "document", idFrom: "document.documentId" },
  uploadVersion: { action: "document.upload_version", entityType: "document", idArg: 0 },
  updateDescription: { action: "document.update", entityType: "document", idArg: 0 },
  delete: { action: "document.delete", entityType: "document", idArg: 0 },
  download: { action: "document.download", entityType: "document", idArg: 0 },
};
export const committeeAuditPlan: AuditPlan<CommitteeAssignmentController> = {
  assignMember: { action: "committee.assign", entityType: "tender", idArg: 0 },
  removeMember: { action: "committee.remove", entityType: "tender", idArg: 0 },
  setDeadline: { action: "committee.set_deadline", entityType: "tender", idArg: 0 },
  declareConflictOfInterest: { action: "committee.declare_conflict", entityType: "tender", idArg: 0 },
};
export const evaluationAuditPlan: AuditPlan<EvaluationController> = {
  createEvaluation: { action: "evaluation.create", entityType: "evaluation", idFrom: "evaluation.evaluationId" },
  submitScores: { action: "evaluation.submit_scores", entityType: "evaluation", idArg: 0 },
  completeEvaluation: { action: "evaluation.complete", entityType: "evaluation", idArg: 0 },
  setMethodology: { action: "evaluation.set_methodology", entityType: "tender", idArg: 0 },
  submitReport: { action: "evaluation.submit_report", entityType: "tender", idArg: 0 },
  recordDeliberation: { action: "evaluation.record_deliberation", entityType: "tender", idArg: 0 },
  initiateReevaluation: { action: "award.reevaluate", entityType: "award", idArg: 0 },
};
export const aiAuditPlan: AuditPlan<AIAnalysisController> = {
  requestAnalysis: { action: "ai.request_analysis", entityType: "tender", idArg: 0 },
  askFollowUp: { action: "ai.follow_up", entityType: "ai_analysis", idArg: 0 },
};
