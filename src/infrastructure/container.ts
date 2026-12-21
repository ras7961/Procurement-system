import { AwardApproverDirectory } from "@/usecases/award/AwardApproverDirectory";
import { UserManagementController } from "@/controllers/UserManagementController";
import { AuditController } from "@/controllers/AuditController";
import { withAudit } from "@/controllers/auditing";
import { ProcurementRequestController } from "@/controllers/ProcurementRequestController";
import { MongoProcurementRequestRepository } from "@/repositories/MongoProcurementRequestRepository";
import { ProcurementRequestUseCase } from "@/usecases/request/ProcurementRequestUseCase";
import { SupplierBidTrackingController } from "@/controllers/SupplierBidTrackingController";
import { SupplierBidTrackingUseCase } from "@/usecases/bid/SupplierBidTrackingUseCase";
import { ComplianceMatrixController } from "@/controllers/ComplianceMatrixController";
import { MongoComplianceReviewRepository } from "@/repositories/MongoComplianceReviewRepository";
import { ComplianceMatrixUseCase } from "@/usecases/compliance/ComplianceMatrixUseCase";
import { readBidDocumentTexts } from "@/usecases/ai/bidDocumentTexts";
import { InsightsController } from "@/controllers/InsightsController";
import { ProcurementInsightsUseCase } from "@/usecases/insights/ProcurementInsightsUseCase";
import { AssistantController } from "@/controllers/AssistantController";
import { AssistantUseCase } from "@/usecases/assistant/AssistantUseCase";
import { RecordAssistantTurnUseCase } from "@/usecases/assistant/history/RecordAssistantTurnUseCase";
import { GetAssistantHistoryUseCase } from "@/usecases/assistant/history/GetAssistantHistoryUseCase";
import { ClearAssistantHistoryUseCase } from "@/usecases/assistant/history/ClearAssistantHistoryUseCase";
import { RecordAssistantFeedbackUseCase } from "@/usecases/assistant/history/RecordAssistantFeedbackUseCase";
import { GetAssistantFeedbackSummaryUseCase } from "@/usecases/assistant/history/GetAssistantFeedbackSummaryUseCase";
import { MongoAssistantHistoryRepository } from "@/repositories/MongoAssistantHistoryRepository";
import { PublicPortalController } from "@/controllers/PublicPortalController";
import { PublicPortalUseCase } from "@/usecases/publicportal/PublicPortalUseCase";
import { generateId } from "@/shared/utilities/uuid";
import * as auditPlans from "@/controllers/auditPlans";
import { MongoAuditRepository } from "@/repositories/MongoAuditRepository";
import { AuditRecorder } from "@/usecases/audit/AuditRecorder";
import { AuditTrailUseCase } from "@/usecases/audit/AuditTrailUseCase";
import { UserManagementUseCase } from "@/usecases/user/UserManagementUseCase";
import { AnalyticsController } from "@/controllers/AnalyticsController";
import { WorkInboxController } from "@/controllers/WorkInboxController";
import { GetWorkInboxUseCase } from "@/usecases/work/GetWorkInboxUseCase";
import { MongoWorkInboxRepository } from "@/repositories/MongoWorkInboxRepository";
import { DocumentController } from "@/controllers/DocumentController";
import { parseDocumentStorageSettings } from "@/infrastructure/configuration/DocumentStorageConfiguration";
import { LocalDocumentStorage } from "@/infrastructure/storage/LocalDocumentStorage";
import { UnavailableDocumentStorage } from "@/infrastructure/storage/UnavailableDocumentStorage";
import { MongoAnalyticsRepository } from "@/repositories/MongoAnalyticsRepository";
import { MongoDocumentRepository } from "@/repositories/MongoDocumentRepository";
import { DocumentAccessPolicy } from "@/usecases/document/DocumentAccessPolicy";
import { DocumentManagementUseCase } from "@/usecases/document/DocumentManagementUseCase";
import { ProcurementAnalyticsUseCase } from "@/usecases/reporting/ProcurementAnalyticsUseCase";
import { NotificationController } from "@/controllers/NotificationController";
import { MongoWorkflowEventRepository } from "@/repositories/MongoWorkflowEventRepository";
import { MongoNotificationRepository } from "@/repositories/MongoNotificationRepository";
import { WorkflowEventRecorder } from "@/usecases/notification/WorkflowEventRecorder";
import { NotificationRecipientResolver } from "@/usecases/notification/NotificationRecipientResolver";
import { NotificationUseCase } from "@/usecases/notification/NotificationUseCase";
import { DEFAULT_NOTIFICATION_POLICY, ProcessWorkflowEventsUseCase } from "@/usecases/notification/ProcessWorkflowEventsUseCase";
import { parseNotificationWorkerSettings } from "@/infrastructure/configuration/NotificationWorkerConfiguration";
import type { NotificationRunnerInterface } from "@/interfaces/services/NotificationRunnerInterface";
import { withSessionRenewal } from "@/controllers/sessionRenewal";
import { AuthenticationController } from "@/controllers/AuthenticationController";
import { HealthController } from "@/controllers/HealthController";
import { SupplierController } from "@/controllers/SupplierController";
import { TenderController } from "@/controllers/TenderController";
import { AuthorizationGuard } from "@/controllers/AuthorizationGuard";
import { BidController } from "@/controllers/BidController";
import { SessionAuthenticator } from "@/controllers/SessionAuthenticator";
import { SESSION_COOKIE_NAME, type SessionCookieSettings } from "@/controllers/sessionCookie";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import type { BidRepositoryInterface } from "@/interfaces/repositories/BidRepositoryInterface";
import type { RevokedTokenRepositoryInterface } from "@/interfaces/repositories/RevokedTokenRepositoryInterface";
import type { RoleRepositoryInterface } from "@/interfaces/repositories/RoleRepositoryInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { UserRepositoryInterface } from "@/interfaces/repositories/UserRepositoryInterface";
import type { PasswordServiceInterface } from "@/interfaces/services/PasswordServiceInterface";
import type { TokenServiceInterface } from "@/interfaces/services/TokenServiceInterface";
import { MongoBidRepository } from "@/repositories/MongoBidRepository";
import { MongoRevokedTokenRepository } from "@/repositories/MongoRevokedTokenRepository";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { MongoSupplierRepository } from "@/repositories/MongoSupplierRepository";
import { MongoTenderRepository } from "@/repositories/MongoTenderRepository";
import { MongoUserRepository } from "@/repositories/MongoUserRepository";
import { Argon2PasswordService } from "@/services/Argon2PasswordService";
import { JwtTokenService } from "@/services/JwtTokenService";
import { SystemHealthProbeAdapter } from "@/services/SystemHealthProbeAdapter";
import { AuthenticateSessionUseCase } from "@/usecases/authentication/AuthenticateSessionUseCase";
import { CreateUserAccountUseCase } from "@/usecases/authentication/CreateUserAccountUseCase";
import { GetCurrentUserUseCase } from "@/usecases/authentication/GetCurrentUserUseCase";
import { LoginUseCase } from "@/usecases/authentication/LoginUseCase";
import { ChangePasswordUseCase } from "@/usecases/authentication/ChangePasswordUseCase";
import { ResetUserPasswordUseCase } from "@/usecases/authentication/ResetUserPasswordUseCase";
import { MongoCredentialStateRepository } from "@/repositories/MongoCredentialStateRepository";
import { MongoLoginAttemptRepository } from "@/repositories/MongoLoginAttemptRepository";
import { RandomPasswordGenerator } from "@/services/RandomPasswordGenerator";
import { LogoutUseCase } from "@/usecases/authentication/LogoutUseCase";
import { RegisterSupplierUseCase } from "@/usecases/authentication/RegisterSupplierUseCase";
import { BidSubmissionUseCase } from "@/usecases/bid/BidSubmissionUseCase";
import { AIAnalysisController } from "@/controllers/AIAnalysisController";
import { ContractController } from "@/controllers/ContractController";
import { ContractDocumentUseCase } from "@/usecases/contract/ContractDocumentUseCase";
import { UnpdfTextExtractor } from "@/services/UnpdfTextExtractor";
import { SimplePdfContractRenderer } from "@/services/SimplePdfContractRenderer";
import { AwardController } from "@/controllers/AwardController";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { AwardCreationPolicyInterface } from "@/interfaces/services/AwardCreationPolicyInterface";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { ClosedAwardCreationPolicy } from "@/services/ClosedAwardCreationPolicy";
import { CreateAwardUseCase } from "@/usecases/award/CreateAwardUseCase";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import { MongoAwardDecisionRepository } from "@/repositories/MongoAwardDecisionRepository";
import { CompleteAwardApprovalUseCase } from "@/usecases/award/CompleteAwardApprovalUseCase";
import { DecideAwardUseCase } from "@/usecases/award/DecideAwardUseCase";
import { PrepareAwardUseCase } from "@/usecases/award/PrepareAwardUseCase";
import { GetAwardUseCase } from "@/usecases/award/GetAwardUseCase";
import { ListAwardsUseCase } from "@/usecases/award/ListAwardsUseCase";
import { AwardAuthorityController } from "@/controllers/AwardAuthorityController";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";
import { MongoAwardApprovalAuthorityRepository } from "@/repositories/MongoAwardApprovalAuthorityRepository";
import { ConfiguredAwardAuthorityPolicy } from "@/services/ConfiguredAwardAuthorityPolicy";
import type { SupplierAffiliationRepositoryInterface } from "@/interfaces/repositories/SupplierAffiliationRepositoryInterface";
import { MongoSupplierAffiliationRepository } from "@/repositories/MongoSupplierAffiliationRepository";
import { AwardConflictValidator } from "@/usecases/award/AwardConflictValidator";
import { RecordSupplierAffiliationUseCase } from "@/usecases/award/RecordSupplierAffiliationUseCase";
import { AssignAwardApprovalAuthorityUseCase } from "@/usecases/award/AssignAwardApprovalAuthorityUseCase";
import { GetAwardApprovalAuthorityUseCase } from "@/usecases/award/GetAwardApprovalAuthorityUseCase";
import { RevokeAwardApprovalAuthorityUseCase } from "@/usecases/award/RevokeAwardApprovalAuthorityUseCase";
import { ValidateAwardApprovalAuthorityUseCase } from "@/usecases/award/ValidateAwardApprovalAuthorityUseCase";
import type { ContractAmendmentRepositoryInterface, ContractMilestoneRepositoryInterface, ContractRepositoryInterface, SupplierPerformanceRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import { MongoContractAmendmentRepository, MongoContractMilestoneRepository, MongoContractRepository, MongoSupplierPerformanceRepository } from "@/repositories/MongoContractRepositories";
import { CreateContractFromAwardUseCase } from "@/usecases/contract/CreateContractFromAwardUseCase";
import { ContractAdministrationUseCase } from "@/usecases/contract/ContractAdministrationUseCase";
import { SupplierPerformanceUseCase } from "@/usecases/performance/SupplierPerformanceUseCase";
import { LlamaServerAIServiceAdapter } from "@/infrastructure/ai/LlamaServerAIServiceAdapter";
import { LlamaServerStatus } from "@/infrastructure/ai/LlamaServerStatus";
import { OpenAICompatibleCloudAIServiceAdapter } from "@/infrastructure/ai/OpenAICompatibleCloudAIServiceAdapter";
import { FailoverAIServiceAdapter } from "@/infrastructure/ai/FailoverAIServiceAdapter";
import type { AIAnalysisRepositoryInterface } from "@/interfaces/repositories/AIAnalysisRepositoryInterface";
import type { AIServiceInterface } from "@/interfaces/services/AIServiceInterface";
import { MongoAIAnalysisRepository } from "@/repositories/MongoAIAnalysisRepository";
import { AIDecisionSupportUseCase } from "@/usecases/ai/AIDecisionSupportUseCase";
import { TranslateAnalysisUseCase } from "@/usecases/ai/TranslateAnalysisUseCase";
import { TranslateAssistantAnswerUseCase } from "@/usecases/ai/TranslateAssistantAnswerUseCase";
import { AwardReconciliationUseCase } from "@/usecases/award/AwardReconciliationUseCase";
import { ReevaluationUseCase } from "@/usecases/evaluation/ReevaluationUseCase";
import { MongoDeliberationRecordRepository } from "@/repositories/MongoDeliberationRecordRepository";
import { MongoReevaluationRepository } from "@/repositories/MongoReevaluationRepository";
import { BidEvaluationUseCase } from "@/usecases/evaluation/BidEvaluationUseCase";
import { CommitteeAssignmentUseCase } from "@/usecases/evaluation/CommitteeAssignmentUseCase";
import { EvaluationSetupUseCase } from "@/usecases/evaluation/EvaluationSetupUseCase";
import { CommitteeAssignmentController } from "@/controllers/CommitteeAssignmentController";
import { MongoCommitteeAssignmentRepository } from "@/repositories/MongoCommitteeAssignmentRepository";
import { MongoEvaluationReportRepository } from "@/repositories/MongoEvaluationReportRepository";
import { MongoEvaluationSetupRepository } from "@/repositories/MongoEvaluationSetupRepository";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";
import { EvaluationController } from "@/controllers/EvaluationController";
import { MongoEvaluationRepository } from "@/repositories/MongoEvaluationRepository";
import type { EvaluationRepositoryInterface } from "@/interfaces/repositories/EvaluationRepositoryInterface";
import { SupplierManagementUseCase } from "@/usecases/supplier/SupplierManagementUseCase";
import { TenderManagementUseCase } from "@/usecases/tender/TenderManagementUseCase";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { CheckSystemHealthUseCase } from "@/usecases/health/CheckSystemHealthUseCase";

/**
 * Composition root.
 *
 * This is the ONLY file allowed to know every layer. It creates the concrete
 * classes and wires them together, so inner layers depend on interfaces while the
 * real implementations are chosen here. Next.js route handlers obtain what they
 * need from getContainer() and do nothing else. Each later stage adds its
 * repositories, services, use cases and controllers here.
 */
export interface Container {
  configuration: EnvironmentConfiguration;
  logger: LoggingAndDeploymentConfiguration;
  mongoDB: MongoDBConnection;
  /** Exposed as interfaces: use cases receive these, never the Mongo classes. */
  userRepository: UserRepositoryInterface;
  roleRepository: RoleRepositoryInterface;
  /** Stage 2A: tender persistence. No use case or route uses it yet. */
  tenderRepository: TenderRepositoryInterface;
  /** Stage 2D: supplier profile persistence. */
  supplierRepository: SupplierRepositoryInterface;
  bidRepository: BidRepositoryInterface;
  /** Stage 3: evaluation persistence. */
  evaluationRepository: EvaluationRepositoryInterface;
  committeeAssignmentRepository: CommitteeAssignmentRepositoryInterface;
  evaluationSetupRepository: EvaluationSetupRepositoryInterface;
  evaluationReportRepository: EvaluationReportRepositoryInterface;
  passwordService: PasswordServiceInterface;
  revokedTokenRepository: RevokedTokenRepositoryInterface;
  tokenService: TokenServiceInterface;
  registerSupplier: RegisterSupplierUseCase;
  createUserAccount: CreateUserAccountUseCase;
  getCurrentUser: GetCurrentUserUseCase;
  login: LoginUseCase;
  logout: LogoutUseCase;
  authenticateSession: AuthenticateSessionUseCase;
  /** The reusable "who is calling?" helper that later controllers use for protected endpoints. */
  sessionAuthenticator: SessionAuthenticator;
  /** Stage 1F: permission check against the CURRENT user and role in the database. */
  authorize: AuthorizeUseCase;
  /** Authenticate, then authorize. Controllers of protected endpoints call guard.require(request, permission). */
  authorizationGuard: AuthorizationGuard;
  /** Idempotent creation of the four approved roles. Run by `npm run seed:roles`, not by a route. */
  seedRoles: SeedRolesUseCase;
  /** Stage 2B: tender operations. */
  tenderManagement: TenderManagementUseCase;
  /** Stage 2C: tender HTTP endpoints. */
  tenderController: TenderController;
  /** Stage 2D: supplier profile operations and HTTP endpoints. */
  supplierManagement: SupplierManagementUseCase;
  supplierController: SupplierController;
  /** Stage 2E: bid submission operations and HTTP endpoints. */
  bidSubmission: BidSubmissionUseCase;
  bidController: BidController;
  /** Stage 3: read-only evaluation operations and endpoints (writes are blocked by the missing committee assignment model). */
  bidEvaluation: BidEvaluationUseCase;
  evaluationController: EvaluationController;
  committeeAssignment: CommitteeAssignmentUseCase;
  evaluationSetup: EvaluationSetupUseCase;
  committeeAssignmentController: CommitteeAssignmentController;
  /** Stage 4: AI decision support (the AI service is provider-independent; the llama.cpp llama-server adapter is wired here). */
  aiAnalysisRepository: AIAnalysisRepositoryInterface;
  aiService: AIServiceInterface;
  aiDecisionSupport: AIDecisionSupportUseCase;
  aiAnalysisController: AIAnalysisController;
  /** Stage 5: contract administration. */
  contractRepository: ContractRepositoryInterface;
  contractMilestoneRepository: ContractMilestoneRepositoryInterface;
  contractAmendmentRepository: ContractAmendmentRepositoryInterface;
  supplierPerformanceRepository: SupplierPerformanceRepositoryInterface;
  contractAdministration: ContractAdministrationUseCase;
  /** Stage 6D: the only way to create a contract (from an Approved award). */
  createContractFromAward: CreateContractFromAwardUseCase;
  supplierPerformanceUseCase: SupplierPerformanceUseCase;
  contractController: ContractController;
  /** Stage 18: procurement requests raised before a tender exists. */
  procurementRequestController: ProcurementRequestController;
  /** Stage 18: the supplier's own bids with tender facts and stage. */
  supplierBidTrackingController: SupplierBidTrackingController;
  /** Stage 18: requirements vs bid evidence, with committee review. */
  complianceMatrixController: ComplianceMatrixController;
  /** Stage 18: price insights and contract delay risk (advisory). */
  insightsController: InsightsController;
  /** Stage 18: role-based AI assistant (advisory, reads only what the caller may see). */
  assistantController: AssistantController;
  /** Stage 18: public transparency portal (no sign-in; allow-listed data only). */
  publicPortalController: PublicPortalController;
  /** Stage 6A: award approval authority (no award decisions). The policy for who may assign it is CLOSED until decided. */
  awardApprovalAuthorityRepository: AwardApprovalAuthorityRepositoryInterface;
  awardAuthorityPolicy: AwardAuthorityPolicyInterface;
  assignAwardAuthority: AssignAwardApprovalAuthorityUseCase;
  revokeAwardAuthority: RevokeAwardApprovalAuthorityUseCase;
  getAwardAuthority: GetAwardApprovalAuthorityUseCase;
  validateAwardAuthority: ValidateAwardApprovalAuthorityUseCase;
  awardAuthorityController: AwardAuthorityController;
  /** Stage 6E: bidder affiliations (conflict-of-interest register; no endpoint) and the single conflict validator used by every award decision. */
  supplierAffiliationRepository: SupplierAffiliationRepositoryInterface;
  recordSupplierAffiliation: RecordSupplierAffiliationUseCase;
  awardConflictValidator: AwardConflictValidator;
  /** Stage 6B: awards (pending only). The policy for who may CREATE one is CLOSED until decided; there is no create/approve endpoint. */
  awardRepository: AwardRepositoryInterface;
  awardCreationPolicy: AwardCreationPolicyInterface;
  createAward: CreateAwardUseCase;
  getAward: GetAwardUseCase;
  listAwards: ListAwardsUseCase;
  awardController: AwardController;
  /** Stage 7: in-app notifications. `notificationRunner` is what the separate notification worker drives. */
  notificationController: NotificationController;
  notificationRunner: NotificationRunnerInterface;
  /** Stage 16: closes Published tenders whose deadline has passed (driven by the in-process job). */
  tenderAutoCloser: { closeExpiredTenders(limit?: number): Promise<number> };
  /** Stage 8: procurement documents (metadata in MongoDB, bytes behind DocumentStorageInterface). */
  documentController: DocumentController;
  /** Stage 9: dashboard, reports and CSV export (read-only). */
  analyticsController: AnalyticsController;
  /** Work inbox: what is awaiting the signed-in user's action (read-only). */
  workInboxController: WorkInboxController;
  userManagementController: UserManagementController;
  /** Stage 13: append-only audit trail. The controllers below are wrapped so audited methods record who did what; the Administrator reads it through auditController. */
  auditRecorder: AuditRecorder;
  auditController: AuditController;
  /** Stage 6C: formal human decisions. Preparation is internal (no endpoint); the creation policy above stays closed. */
  awardDecisionRepository: AwardDecisionRepositoryInterface;
  prepareAward: PrepareAwardUseCase;
  /** Stage 6G: what the scheduled worker runs (only scripts/award-reconciliation-worker.ts starts a schedule; no route does). */
  awardReconciliation: AwardReconciliationUseCase;
  decideAward: DecideAwardUseCase;
  completeAwardApproval: CompleteAwardApprovalUseCase;
  authenticationController: AuthenticationController;
  healthController: HealthController;
}

export function createContainer(source: Readonly<Record<string, string | undefined>> = process.env): Container {
  const configuration = new EnvironmentConfiguration(source);
  const logger = new LoggingAndDeploymentConfiguration(configuration);
  const mongoDB = new MongoDBConnection(configuration, logger);

  // Both repositories share the one MongoDBConnection. Neither connects until first used.
  const userRepository = new MongoUserRepository(mongoDB);
  const roleRepository = new MongoRoleRepository(mongoDB);
  const tenderRepository = new MongoTenderRepository(mongoDB);
  const supplierRepository = new MongoSupplierRepository(mongoDB);
  const bidRepository = new MongoBidRepository(mongoDB);
  const evaluationRepository = new MongoEvaluationRepository(mongoDB);
  const committeeAssignmentRepository = new MongoCommitteeAssignmentRepository(mongoDB);
  const evaluationSetupRepository = new MongoEvaluationSetupRepository(mongoDB);
  const evaluationReportRepository = new MongoEvaluationReportRepository(mongoDB);
  // Stage 7: the durable event outbox. Use cases report committed workflow steps to `workflowEvents`; the notification worker turns them into notifications.
  const workflowEventRepository = new MongoWorkflowEventRepository(mongoDB);
  const notificationRepository = new MongoNotificationRepository(mongoDB);
  const workflowEvents = new WorkflowEventRecorder(workflowEventRepository, logger);
  // Argon2id. The native library is loaded on the first hash/verify call.
  const passwordService = new Argon2PasswordService();

  // JWT tokens with persistent revocation. The JWT settings are read on first use, not here, so a
  // missing production secret cannot stop the application (or the health check) from starting.
  const revokedTokenRepository = new MongoRevokedTokenRepository(mongoDB);
  const tokenService = new JwtTokenService(() => configuration.getJwtSettings(), revokedTokenRepository, {
    onEphemeralSecret: () =>
      logger.logWarning("JWT_SECRET is not set: using a temporary secret for this process. Tokens stop working on restart."),
  });

  // Authentication use cases receive interfaces only.
  const registerSupplier = new RegisterSupplierUseCase(userRepository, roleRepository, passwordService);
  const createUserAccount = new CreateUserAccountUseCase(userRepository, roleRepository, passwordService);
  // Stage 11: credential state (temporary-password flag, session cut-off) and failed-sign-in counting, both in MongoDB.
  const credentialStates = new MongoCredentialStateRepository(mongoDB);
  const loginAttempts = new MongoLoginAttemptRepository(mongoDB);
  const getCurrentUser = new GetCurrentUserUseCase(userRepository, roleRepository, credentialStates);
  const login = new LoginUseCase(userRepository, roleRepository, passwordService, tokenService, loginAttempts, undefined, workflowEvents);
  const changePassword = new ChangePasswordUseCase(userRepository, roleRepository, passwordService, tokenService, credentialStates, loginAttempts, undefined, workflowEvents);
  const logout = new LogoutUseCase(tokenService);

  // HTTP adapter for authentication (Stage 1E). The cookie is Secure in production, and the origin
  // used for the CSRF check is read from APP_ORIGIN when a request arrives, not at start-up.
  const authenticateSession = new AuthenticateSessionUseCase(tokenService, getCurrentUser);
  const sessionCookie: SessionCookieSettings = { name: SESSION_COOKIE_NAME, secure: configuration.isProduction() };
  const sessionAuthenticator = new SessionAuthenticator(authenticateSession, sessionCookie);
  const authenticationController = new AuthenticationController(registerSupplier, login, logout, sessionAuthenticator, {
    cookie: sessionCookie,
    allowedOrigin: () => configuration.getAppOrigin(),
    logger,
  }, changePassword);

  // Authorization (Stage 1F) reads user and role from storage on every check; it never uses token claims.
  const authorize = new AuthorizeUseCase(userRepository, roleRepository);
  const authorizationGuard = new AuthorizationGuard(sessionAuthenticator, authorize);
  const seedRoles = new SeedRolesUseCase(roleRepository);
  const awardApprovalAuthorityRepository = new MongoAwardApprovalAuthorityRepository(mongoDB);
  const tenderManagement = new TenderManagementUseCase(authorize, tenderRepository, userRepository, roleRepository, undefined, undefined, workflowEvents, committeeAssignmentRepository, awardApprovalAuthorityRepository);
  const tenderController = new TenderController(tenderManagement, authorizationGuard, {
    allowedOrigin: () => configuration.getAppOrigin(),
    logger,
  });
  const supplierManagement = new SupplierManagementUseCase(authorize, supplierRepository, userRepository, roleRepository);
  const supplierController = new SupplierController(supplierManagement, authorizationGuard, {
    allowedOrigin: () => configuration.getAppOrigin(),
    logger,
  });

  const bidSubmission = new BidSubmissionUseCase(authorize, bidRepository, tenderRepository, supplierRepository, undefined, undefined, committeeAssignmentRepository, workflowEvents);
  const bidController = new BidController(bidSubmission, authorizationGuard, {
    allowedOrigin: () => configuration.getAppOrigin(),
    logger,
  });

  const awardRepository = new MongoAwardRepository(mongoDB);
  const awardDecisionRepository = new MongoAwardDecisionRepository(mongoDB);
  const reevaluationRepository = new MongoReevaluationRepository(mongoDB);
  const deliberationRecordRepository = new MongoDeliberationRecordRepository(mongoDB);
  const awardRules = { users: userRepository, tenders: tenderRepository, reports: evaluationReportRepository, bids: bidRepository, suppliers: supplierRepository };
  const prepareAward = new PrepareAwardUseCase(awardRules, awardRepository, (error) => logger.logError("Award preparation failed after report submission.", error), undefined, undefined, workflowEvents);
  const bidEvaluation = new BidEvaluationUseCase(
    authorize,
    evaluationRepository,
    tenderRepository,
    bidRepository,
    evaluationSetupRepository,
    committeeAssignmentRepository,
    evaluationReportRepository,
    undefined,
    prepareAward,
    reevaluationRepository,
    workflowEvents,
    deliberationRecordRepository,
    awardApprovalAuthorityRepository,
  );
  const evaluationSetup = new EvaluationSetupUseCase(authorize, evaluationSetupRepository, tenderRepository, bidRepository, committeeAssignmentRepository, undefined, undefined, awardApprovalAuthorityRepository);
  const committeeAssignment = new CommitteeAssignmentUseCase(authorize, committeeAssignmentRepository, tenderRepository, userRepository, roleRepository, evaluationReportRepository, undefined, undefined, workflowEvents);
  const controllerOptions = { allowedOrigin: () => configuration.getAppOrigin(), logger };
  const awardReconciliation = new AwardReconciliationUseCase(awardDecisionRepository, awardRepository, evaluationReportRepository, reevaluationRepository, prepareAward, undefined, undefined, workflowEvents);
  const reevaluation = new ReevaluationUseCase(
    authorize, awardRepository, awardDecisionRepository, tenderRepository, evaluationReportRepository, reevaluationRepository, committeeAssignmentRepository,
    undefined, undefined,
    // Audit line: who, which award, what happened. No supplier, bid, score or justification text.
    (event) => (event.event === "reevaluation_refused" ? logger.logWarning("Reevaluation refused.", { ...event }) : logger.logInfo("Reevaluation recorded.", { ...event })),
    workflowEvents,
  );
  const evaluationController = new EvaluationController(bidEvaluation, evaluationSetup, authorizationGuard, controllerOptions, reevaluation);
  const committeeAssignmentController = new CommitteeAssignmentController(committeeAssignment, authorizationGuard, controllerOptions);

  const aiAnalysisRepository = new MongoAIAnalysisRepository(mongoDB);
  // Stage 22: one status client shared by the adapter (context budgeting) and the health probe, so /props and /health are cached once.
  const llamaStatus = new LlamaServerStatus(() => configuration.getAISettings());
  const localAI = new LlamaServerAIServiceAdapter(() => configuration.getAISettings(), { status: llamaStatus });
  // Cloud AI is the primary provider when a key is configured; the local llama-server stays as the fallback.
  const cloudAISettings = configuration.getCloudAISettings();
  const aiService = cloudAISettings
    ? new FailoverAIServiceAdapter(
        [{ name: "cloud", ai: new OpenAICompatibleCloudAIServiceAdapter(cloudAISettings) }, { name: "local", ai: localAI }],
        ({ from, to, error }) => {
          const e = error as { name?: unknown; code?: unknown; details?: unknown } | null;
          logger.logWarning("AI provider unavailable; using the fallback.", { from, to, error: { name: e?.name, code: e?.code, details: e?.details } });
        },
      )
    : localAI;

  const procurementRequestRepository = new MongoProcurementRequestRepository(mongoDB);
  const procurementRequests = new ProcurementRequestUseCase(authorize, procurementRequestRepository, userRepository, roleRepository, tenderManagement, generateId);
  const procurementRequestController = new ProcurementRequestController(procurementRequests, authorizationGuard, controllerOptions);

  const supplierBidTracking = new SupplierBidTrackingUseCase(authorize, bidSubmission, tenderRepository, awardRepository, async (userId) => (await supplierRepository.findByUserId(userId))?.supplierId ?? null);
  const supplierBidTrackingController = new SupplierBidTrackingController(supplierBidTracking, authorizationGuard, controllerOptions);

  const contractRepository = new MongoContractRepository(mongoDB);
  const contractMilestoneRepository = new MongoContractMilestoneRepository(mongoDB);
  const contractAmendmentRepository = new MongoContractAmendmentRepository(mongoDB);
  const supplierPerformanceRepository = new MongoSupplierPerformanceRepository(mongoDB);
  const contractAdministration = new ContractAdministrationUseCase(authorize, contractRepository, contractMilestoneRepository, contractAmendmentRepository, supplierRepository, undefined, undefined, workflowEvents);
  const insights = new ProcurementInsightsUseCase(authorize, tenderManagement, bidSubmission, contractAdministration, tenderRepository, contractRepository, contractMilestoneRepository, supplierPerformanceRepository);
  const insightsController = new InsightsController(insights, authorizationGuard, controllerOptions);
  const supplierPerformanceUseCase = new SupplierPerformanceUseCase(authorize, contractRepository, supplierPerformanceRepository, supplierRepository);

  // Award authority administration stays closed unless specific user IDs are configured (never role-based).
  const awardAuthorityPolicy = new ConfiguredAwardAuthorityPolicy(configuration.getAwardAuthorityAdministratorIds());
  const assignAwardAuthority = new AssignAwardApprovalAuthorityUseCase(userRepository, roleRepository, tenderRepository, awardApprovalAuthorityRepository, awardAuthorityPolicy);
  const revokeAwardAuthority = new RevokeAwardApprovalAuthorityUseCase(userRepository, roleRepository, awardApprovalAuthorityRepository, awardAuthorityPolicy);
  const getAwardAuthority = new GetAwardApprovalAuthorityUseCase(authorize, awardApprovalAuthorityRepository, userRepository, roleRepository, tenderRepository);
  const validateAwardAuthority = new ValidateAwardApprovalAuthorityUseCase(userRepository, roleRepository, tenderRepository, awardApprovalAuthorityRepository);
  const awardAuthorityController = new AwardAuthorityController(getAwardAuthority, authorizationGuard, controllerOptions, assignAwardAuthority, revokeAwardAuthority);
  const supplierAffiliationRepository = new MongoSupplierAffiliationRepository(mongoDB);
  const recordSupplierAffiliation = new RecordSupplierAffiliationUseCase(userRepository, roleRepository, supplierRepository, supplierAffiliationRepository, awardAuthorityPolicy);
  const awardConflictValidator = new AwardConflictValidator(committeeAssignmentRepository, evaluationSetupRepository, evaluationRepository, evaluationReportRepository, bidRepository, supplierRepository, supplierAffiliationRepository);

  const awardCreationPolicy = new ClosedAwardCreationPolicy();
  const createAward = new CreateAwardUseCase(userRepository, roleRepository, tenderRepository, evaluationReportRepository, bidRepository, supplierRepository, awardRepository, awardCreationPolicy);
  const decideAward = new DecideAwardUseCase(awardRules, awardRepository, awardDecisionRepository, awardConflictValidator, validateAwardAuthority, undefined, undefined, (event) => (event.outcome === "refused" ? logger.logWarning("Award decision refused.", { ...event }) : logger.logInfo("Award decision recorded.", { ...event })), workflowEvents);
  const completeAwardApproval = new CompleteAwardApprovalUseCase(awardDecisionRepository);
  const createContractFromAward = new CreateContractFromAwardUseCase(authorize, contractRepository, awardRepository, awardDecisionRepository, tenderRepository, evaluationReportRepository, bidRepository, supplierRepository, userRepository, undefined, undefined, workflowEvents);
  const contractController = new ContractController(contractAdministration, supplierPerformanceUseCase, authorizationGuard, controllerOptions, createContractFromAward, new ContractDocumentUseCase(contractAdministration, tenderRepository, supplierRepository, new SimplePdfContractRenderer()));
  const getAward = new GetAwardUseCase(authorize, tenderRepository, committeeAssignmentRepository, awardRepository, awardDecisionRepository, awardApprovalAuthorityRepository);
  const listAwards = new ListAwardsUseCase(authorize, tenderRepository, committeeAssignmentRepository, awardRepository, awardApprovalAuthorityRepository, awardDecisionRepository);
  const awardController = new AwardController(getAward, listAwards, authorizationGuard, controllerOptions, decideAward);

  // Stage 8: documents. Bid read rules are reused through BidSubmissionUseCase (never re-implemented); bytes never go to MongoDB.
  const documentSettings = parseDocumentStorageSettings(source);
  if (!documentSettings.ok) logger.logWarning("Document storage is not configured correctly; document operations are unavailable.", { problems: documentSettings.problems });
  const documentStorage = documentSettings.ok ? new LocalDocumentStorage(documentSettings.settings.directory) : new UnavailableDocumentStorage();
  const documentMaxBytes = documentSettings.ok ? documentSettings.settings.maxFileBytes : 10 * 1024 * 1024;
  const documentAccess = new DocumentAccessPolicy(authorize, tenderRepository, supplierRepository, bidRepository, awardRepository, contractRepository, contractMilestoneRepository, committeeAssignmentRepository, evaluationReportRepository, reevaluationRepository, (input) => bidSubmission.getBid(input), undefined, procurementRequestRepository);
  const documentRepository = new MongoDocumentRepository(mongoDB);
  const documentManagement = new DocumentManagementUseCase(documentRepository, documentStorage, documentAccess, documentMaxBytes, undefined, (event) => (event.event === "denied" || event.event === "refused" || event.event === "failed" || event.event === "integrity_failed" ? logger.logWarning("Document operation not completed.", { ...event }) : logger.logInfo("Document event.", { ...event })), (error) => logger.logError("A stored document file may be left without a record (or a record without a confirmed outcome); no automatic cleanup was possible.", error));
  const documentController = new DocumentController(documentManagement, authorizationGuard, controllerOptions, documentMaxBytes);
  const aiDecisionSupport = new AIDecisionSupportUseCase(authorize, aiAnalysisRepository, tenderRepository, bidRepository, committeeAssignmentRepository, aiService, undefined, undefined, { documents: documentRepository, storage: documentStorage, pdf: new UnpdfTextExtractor() });
  const complianceMatrix = new ComplianceMatrixUseCase(
    authorize, (input) => bidSubmission.getBid(input), tenderRepository, new MongoComplianceReviewRepository(mongoDB),
    async (bidId) => (await readBidDocumentTexts(documentRepository, documentStorage, bidId, new UnpdfTextExtractor())).map((f) => ({ name: f.filename, text: f.text })),
    (input) => aiDecisionSupport.getTenderAnalyses(input),
  );
  const workInboxRepository = new MongoWorkInboxRepository(mongoDB);
  const workInboxUseCase = new GetWorkInboxUseCase(authorize, workInboxRepository);
  const notificationUseCase = new NotificationUseCase(notificationRepository);
  const assistant = new AssistantUseCase(authorize, {
    listTenders: (i) => tenderManagement.listTenders(i) as never, getTender: (i) => tenderManagement.getTender(i) as never,
    listRequests: (i) => procurementRequests.listRequests(i) as never, listMyBids: (i) => supplierBidTracking.listMyBids(i) as never,
    listContracts: (i) => contractAdministration.listContracts(i) as never, getBid: (i) => bidSubmission.getBid(i) as never,
    readBidFiles: async (bidId) => (await readBidDocumentTexts(documentRepository, documentStorage, bidId, new UnpdfTextExtractor())).map((f) => ({ name: f.filename, text: f.text })),
    getWorkInbox: (i) => workInboxUseCase.execute(i) as never,
    listNotifications: (i) => notificationUseCase.list(i) as never,
    listAwards: (i) => listAwards.execute(i as never) as never,
    listMyAssignments: (i) => committeeAssignment.listMyAssignments(i) as never,
    getEvaluationProgress: (i) => bidEvaluation.getProgress(i) as never,
    getOverdueMilestones: (i) => contractAdministration.getOverdueMilestones(i) as never,
    delayRisks: (i) => insights.delayRisks(i) as never,
    priceInsights: (i) => insights.priceInsights(i) as never,
  }, aiService);
  const translateAssistant = new TranslateAssistantAnswerUseCase(authorize, aiService);
  const translateAnalysis = new TranslateAnalysisUseCase(aiDecisionSupport, aiService);
  const assistantHistoryRepository = new MongoAssistantHistoryRepository(mongoDB);
  const assistantController = new AssistantController(
    assistant,
    translateAssistant,
    new RecordAssistantTurnUseCase(assistantHistoryRepository),
    new GetAssistantHistoryUseCase(assistantHistoryRepository),
    new ClearAssistantHistoryUseCase(assistantHistoryRepository),
    new RecordAssistantFeedbackUseCase(assistantHistoryRepository),
    new GetAssistantFeedbackSummaryUseCase(authorize, assistantHistoryRepository),
    authorizationGuard,
    controllerOptions,
  );
  const publicPortalController = new PublicPortalController(new PublicPortalUseCase(tenderRepository, awardRepository, contractRepository, supplierRepository), controllerOptions);
  const complianceMatrixController = new ComplianceMatrixController(complianceMatrix, authorizationGuard, controllerOptions);
  const aiAnalysisController = new AIAnalysisController(aiDecisionSupport, translateAnalysis, authorizationGuard, controllerOptions);

  // Stage 9: read-only dashboard and reports. Scope comes from the stored role; it never goes through a procurement use case that could change data.
  const userManagementController = new UserManagementController(new UserManagementUseCase(authorize, userRepository, roleRepository), createUserAccount, authorizationGuard, { ...controllerOptions, allowedOrigin: () => configuration.getAppOrigin() },
    new ResetUserPasswordUseCase(authorize, userRepository, roleRepository, passwordService, new RandomPasswordGenerator(), credentialStates, loginAttempts));
  const analyticsController = new AnalyticsController(new ProcurementAnalyticsUseCase(authorize, new MongoAnalyticsRepository(mongoDB), supplierRepository), authorizationGuard, controllerOptions);
  const workInboxController = new WorkInboxController(workInboxUseCase, authorizationGuard, controllerOptions);
  const notificationController = new NotificationController(notificationUseCase, authorizationGuard, controllerOptions);
  const workerSettings = parseNotificationWorkerSettings(source);
  const notificationPolicy = workerSettings.ok
    ? { ...DEFAULT_NOTIFICATION_POLICY, leaseMs: workerSettings.settings.leaseSeconds * 1000, maxAttempts: workerSettings.settings.maxAttempts, upcomingDays: workerSettings.settings.upcomingDays, readNotificationRetentionDays: workerSettings.settings.readRetentionDays }
    : DEFAULT_NOTIFICATION_POLICY; // an invalid worker setting never stops the web application; the worker itself refuses to start
  const notificationResolver = new NotificationRecipientResolver(authorize, tenderRepository, bidRepository, supplierRepository, awardRepository, contractRepository, contractMilestoneRepository, committeeAssignmentRepository, new AwardApproverDirectory(awardApprovalAuthorityRepository, validateAwardAuthority, awardConflictValidator), userRepository, roleRepository, workInboxRepository);
  const notificationRunner = new ProcessWorkflowEventsUseCase(workflowEventRepository, notificationRepository, notificationResolver, workflowEvents, contractMilestoneRepository, contractRepository, notificationPolicy, undefined, undefined, committeeAssignmentRepository);

  // Stage 13: audit trail. The wrapper sits on the controllers (the HTTP boundary), so no use case changes.
  const auditRepository = new MongoAuditRepository(mongoDB);
  const auditRecorder = new AuditRecorder(auditRepository, logger);
  const auditController = new AuditController(new AuditTrailUseCase(authorize, auditRepository), authorizationGuard, controllerOptions);
  const audited = { recorder: auditRecorder, sessions: sessionAuthenticator };

  // Stage 20: sliding session. Outermost wrapper: an authenticated request that is due for renewal gets a fresh session cookie.
  const renew = <T extends object>(controller: T): T => withSessionRenewal(controller, { sessions: sessionAuthenticator, cookie: sessionCookie });

  const probe = new SystemHealthProbeAdapter(configuration, mongoDB, llamaStatus);
  const healthController = new HealthController(new CheckSystemHealthUseCase(probe));

  return {
    configuration,
    logger,
    mongoDB,
    userRepository,
    roleRepository,
    tenderRepository,
    supplierRepository,
    bidRepository,
    evaluationRepository,
    committeeAssignmentRepository,
    evaluationSetupRepository,
    evaluationReportRepository,
    passwordService,
    revokedTokenRepository,
    tokenService,
    registerSupplier,
    createUserAccount,
    getCurrentUser,
    login,
    logout,
    authenticateSession,
    sessionAuthenticator,
    authorize,
    authorizationGuard,
    seedRoles,
    tenderManagement,
    tenderController: renew(withAudit(tenderController, auditPlans.tenderAuditPlan, audited)),
    supplierManagement,
    supplierController: renew(withAudit(supplierController, auditPlans.supplierAuditPlan, audited)),
    bidSubmission,
    bidController: renew(withAudit(bidController, auditPlans.bidAuditPlan, audited)),
    bidEvaluation,
    evaluationController: renew(withAudit(evaluationController, auditPlans.evaluationAuditPlan, audited)),
    committeeAssignment,
    evaluationSetup,
    committeeAssignmentController: renew(withAudit(committeeAssignmentController, auditPlans.committeeAuditPlan, audited)),
    aiAnalysisRepository,
    aiService,
    aiDecisionSupport,
    aiAnalysisController: renew(withAudit(aiAnalysisController, auditPlans.aiAuditPlan, audited)),
    contractRepository,
    contractMilestoneRepository,
    contractAmendmentRepository,
    supplierPerformanceRepository,
    contractAdministration,
    createContractFromAward,
    supplierPerformanceUseCase,
    contractController: renew(withAudit(contractController, auditPlans.contractAuditPlan, audited)),
    supplierBidTrackingController: renew(supplierBidTrackingController),
    insightsController: renew(insightsController),
    publicPortalController,
    assistantController: renew(withAudit(assistantController, auditPlans.assistantAuditPlan, audited)),
    complianceMatrixController: renew(withAudit(complianceMatrixController, auditPlans.complianceMatrixAuditPlan, audited)),
    procurementRequestController: renew(withAudit(procurementRequestController, auditPlans.procurementRequestAuditPlan, audited)),
    awardApprovalAuthorityRepository,
    awardAuthorityPolicy,
    assignAwardAuthority,
    revokeAwardAuthority,
    getAwardAuthority,
    validateAwardAuthority,
    awardAuthorityController: renew(withAudit(awardAuthorityController, auditPlans.awardAuthorityAuditPlan, audited)),
    supplierAffiliationRepository,
    recordSupplierAffiliation,
    awardConflictValidator,
    awardRepository,
    awardCreationPolicy,
    createAward,
    getAward,
    listAwards,
    awardController: renew(withAudit(awardController, auditPlans.awardAuditPlan, audited)),
    awardDecisionRepository,
    prepareAward,
    awardReconciliation,
    decideAward,
    completeAwardApproval,
    notificationController: renew(notificationController),
    documentController: renew(withAudit(documentController, auditPlans.documentAuditPlan, audited)),
    analyticsController: renew(analyticsController),
    workInboxController: renew(workInboxController),
    userManagementController: renew(withAudit(userManagementController, auditPlans.userAuditPlan, audited)),
    notificationRunner,
    tenderAutoCloser: tenderManagement,
    authenticationController: renew(withAudit(authenticationController, auditPlans.authenticationAuditPlan, audited)),
    healthController,
    auditRecorder,
    auditController: renew(auditController),
  };
}

// Next.js dev mode reloads modules on every change. Keeping the container on
// globalThis prevents each reload from opening a new MongoDB connection pool.
const CONTAINER_KEY = Symbol.for("procurement-system.container");
type ContainerHolder = Record<symbol, Container | undefined>;

export function getContainer(): Container {
  const holder = globalThis as unknown as ContainerHolder;
  holder[CONTAINER_KEY] ??= createContainer();
  return holder[CONTAINER_KEY];
}

