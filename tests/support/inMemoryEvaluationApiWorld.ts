import { AIAnalysisController } from "@/controllers/AIAnalysisController";
import { AIDecisionSupportUseCase } from "@/usecases/ai/AIDecisionSupportUseCase";
import { TranslateAnalysisUseCase } from "@/usecases/ai/TranslateAnalysisUseCase";
import type { AITranslationInterface } from "@/interfaces/services/AITranslationInterface";
import { CreateContractFromAwardUseCase } from "@/usecases/contract/CreateContractFromAwardUseCase";
import { ContractController } from "@/controllers/ContractController";
import { ContractAdministrationUseCase } from "@/usecases/contract/ContractAdministrationUseCase";
import { SupplierPerformanceUseCase } from "@/usecases/performance/SupplierPerformanceUseCase";
import { InMemoryContractAmendmentRepository, InMemoryContractMilestoneRepository, InMemoryContractRepository, InMemorySupplierPerformanceRepository } from "./InMemoryContractRepositories";
import { InMemoryAwardDecisionRepository } from "./InMemoryAwardDecisionRepository";
import { DecideAwardUseCase } from "@/usecases/award/DecideAwardUseCase";
import { PrepareAwardUseCase } from "@/usecases/award/PrepareAwardUseCase";
import { ValidateAwardApprovalAuthorityUseCase } from "@/usecases/award/ValidateAwardApprovalAuthorityUseCase";
import { AwardController } from "@/controllers/AwardController";
import { GetAwardUseCase } from "@/usecases/award/GetAwardUseCase";
import { ListAwardsUseCase } from "@/usecases/award/ListAwardsUseCase";
import { InMemoryAwardRepository } from "./InMemoryAwardRepository";
import { ConfiguredAwardAuthorityPolicy } from "@/services/ConfiguredAwardAuthorityPolicy";
import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";
import { ReevaluationUseCase, type ReevaluationAuditEvent } from "@/usecases/evaluation/ReevaluationUseCase";
import { InMemoryDeliberationRecordRepository } from "./InMemoryDeliberationRecordRepository";
import { InMemoryReevaluationRepository } from "./InMemoryReevaluationRepository";
import { AwardConflictValidator } from "@/usecases/award/AwardConflictValidator";
import { AssignAwardApprovalAuthorityUseCase } from "@/usecases/award/AssignAwardApprovalAuthorityUseCase";
import { RevokeAwardApprovalAuthorityUseCase } from "@/usecases/award/RevokeAwardApprovalAuthorityUseCase";
import { RecordSupplierAffiliationUseCase } from "@/usecases/award/RecordSupplierAffiliationUseCase";
import { InMemorySupplierAffiliationRepository } from "./InMemorySupplierAffiliationRepository";
import { AwardAuthorityController } from "@/controllers/AwardAuthorityController";
import { GetAwardApprovalAuthorityUseCase } from "@/usecases/award/GetAwardApprovalAuthorityUseCase";
import { InMemoryAwardApprovalAuthorityRepository } from "./InMemoryAwardApprovalAuthorityRepository";
import { FakeAIService } from "./FakeAIService";
import { InMemoryAIAnalysisRepository } from "./InMemoryAIAnalysisRepository";
import type { JwtSettings } from "@/infrastructure/configuration/EnvironmentConfiguration";
import type { Container } from "@/infrastructure/container";
import { AuthenticationController } from "@/controllers/AuthenticationController";
import { AuthorizationGuard } from "@/controllers/AuthorizationGuard";
import { BidController } from "@/controllers/BidController";
import { CommitteeAssignmentController } from "@/controllers/CommitteeAssignmentController";
import { EvaluationController } from "@/controllers/EvaluationController";
import { SessionAuthenticator } from "@/controllers/SessionAuthenticator";
import { SESSION_COOKIE_NAME } from "@/controllers/sessionCookie";
import { JwtTokenService } from "@/services/JwtTokenService";
import { generateId } from "@/shared/utilities/uuid";
import { AuthenticateSessionUseCase } from "@/usecases/authentication/AuthenticateSessionUseCase";
import { GetCurrentUserUseCase } from "@/usecases/authentication/GetCurrentUserUseCase";
import { LoginUseCase } from "@/usecases/authentication/LoginUseCase";
import { LogoutUseCase } from "@/usecases/authentication/LogoutUseCase";
import { RegisterSupplierUseCase } from "@/usecases/authentication/RegisterSupplierUseCase";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { BidSubmissionUseCase } from "@/usecases/bid/BidSubmissionUseCase";
import { BidEvaluationUseCase } from "@/usecases/evaluation/BidEvaluationUseCase";
import { CommitteeAssignmentUseCase } from "@/usecases/evaluation/CommitteeAssignmentUseCase";
import { EvaluationSetupUseCase } from "@/usecases/evaluation/EvaluationSetupUseCase";
import { InMemoryBidRepository } from "./InMemoryBidRepository";
import { InMemoryCommitteeAssignmentRepository } from "./InMemoryCommitteeAssignmentRepository";
import { InMemoryEvaluationReportRepository } from "./InMemoryEvaluationReportRepository";
import { InMemoryEvaluationRepository } from "./InMemoryEvaluationRepository";
import { InMemoryEvaluationSetupRepository } from "./InMemoryEvaluationSetupRepository";
import { InMemoryRevokedTokenRepository } from "./InMemoryRevokedTokenRepository";
import { InMemoryRoleRepository } from "./InMemoryRoleRepository";
import { InMemorySupplierRepository } from "./InMemorySupplierRepository";
import { InMemoryWorkflowEventRepository } from "./InMemoryWorkflowEventRepository";
import { InMemoryNotificationRepository } from "./InMemoryNotificationRepository";
import { NotificationController } from "@/controllers/NotificationController";
import { AwardApproverDirectory } from "@/usecases/award/AwardApproverDirectory";
import { NotificationRecipientResolver } from "@/usecases/notification/NotificationRecipientResolver";
import { NotificationUseCase } from "@/usecases/notification/NotificationUseCase";
import { DEFAULT_NOTIFICATION_POLICY, ProcessWorkflowEventsUseCase } from "@/usecases/notification/ProcessWorkflowEventsUseCase";
import { WorkflowEventRecorder } from "@/usecases/notification/WorkflowEventRecorder";
import { InMemoryTenderRepository } from "./InMemoryTenderRepository";
import { InMemoryUserRepository } from "./InMemoryUserRepository";
import { FakePasswordService } from "./authFakes";
import { installContainer, uninstallContainer } from "./authApiTestKit";
import { TENDER_NOW } from "./fixtures";

export const APP_ORIGIN = "https://procurement.example.org";

/** In-memory world for the evaluation API tests: real auth, guard, controllers and use cases; a controllable clock. */
export async function createInMemoryEvaluationApiWorld() {
  const settings: JwtSettings = { secret: `${generateId()}${generateId()}`, issuer: "procurement-system", audience: "procurement-system-api", accessTokenTtlSeconds: 900, secretSource: "environment" };
  const users = new InMemoryUserRepository();
  const roles = new InMemoryRoleRepository();
  const suppliers = new InMemorySupplierRepository();
  const tenders = new InMemoryTenderRepository();
  const bids = new InMemoryBidRepository();
  const evaluations = new InMemoryEvaluationRepository();
  const assignments = new InMemoryCommitteeAssignmentRepository();
  const setups = new InMemoryEvaluationSetupRepository();
  const reports = new InMemoryEvaluationReportRepository();
  const reevaluations = new InMemoryReevaluationRepository();
  const deliberations = new InMemoryDeliberationRecordRepository();
  const reevaluationAudit: ReevaluationAuditEvent[] = [];
  const analyses = new InMemoryAIAnalysisRepository();
  const contracts = new InMemoryContractRepository();
  const milestones = new InMemoryContractMilestoneRepository();
  const amendments = new InMemoryContractAmendmentRepository();
  const performance = new InMemorySupplierPerformanceRepository();
  const awards = new InMemoryAwardRepository();
  const authorities = new InMemoryAwardApprovalAuthorityRepository();
  const awardDecisions = new InMemoryAwardDecisionRepository(awards, tenders);
  const affiliations = new InMemorySupplierAffiliationRepository();
  /** The authority policy, swappable by tests. Default: CLOSED (nobody), exactly like production without configuration. */
  const authorityPolicy: { current: AwardAuthorityPolicyInterface } = { current: new ConfiguredAwardAuthorityPolicy([]) };
  const delegatingPolicy: AwardAuthorityPolicyInterface = { canAdministerAuthority: (actor) => authorityPolicy.current.canAdministerAuthority(actor) };
  const auditEvents: unknown[] = [];
  // Stage 7: in-memory outbox + notification store (NOT MongoDB), real recorder / resolver / processor / controller.
  const workflowEvents = new InMemoryWorkflowEventRepository();
  const notifications = new InMemoryNotificationRepository();
  const recorderWarnings: unknown[] = [];
  const ai = new FakeAIService();
  const passwords = new FakePasswordService();
  const loggedErrors: unknown[] = [];
  const clock = { now: TENDER_NOW };
  await new SeedRolesUseCase(roles).execute();

  const tokenService = new JwtTokenService(() => settings, new InMemoryRevokedTokenRepository());
  const cookie = { name: SESSION_COOKIE_NAME, secure: true };
  const allowedOrigin = () => APP_ORIGIN;
  const logger = { logError: (_m: string, error?: unknown) => void loggedErrors.push(error) };
  const options = { allowedOrigin, logger };
  const sessionAuthenticator = new SessionAuthenticator(new AuthenticateSessionUseCase(tokenService, new GetCurrentUserUseCase(users, roles)), cookie);
  const authorize = new AuthorizeUseCase(users, roles);
  const guard = new AuthorizationGuard(sessionAuthenticator, authorize);

  const awardRules = { users, tenders, reports, bids, suppliers };
  const recorder = new WorkflowEventRecorder(workflowEvents, { logWarning: (_m, c) => void recorderWarnings.push(c) }, () => clock.now);
  const prepareAward = new PrepareAwardUseCase(awardRules, awards, (e) => void loggedErrors.push(e), () => clock.now, undefined, recorder);
  const conflictValidator = new AwardConflictValidator(assignments, setups, evaluations, reports, bids, suppliers, affiliations);
  const decideAward = new DecideAwardUseCase(awardRules, awards, awardDecisions, conflictValidator, new ValidateAwardApprovalAuthorityUseCase(users, roles, tenders, authorities, () => clock.now), () => clock.now, undefined, (e) => void auditEvents.push(e), recorder);
  const reevaluation = new ReevaluationUseCase(authorize, awards, awardDecisions, tenders, reports, reevaluations, assignments, () => clock.now, undefined, (e) => void reevaluationAudit.push(e), recorder);
  const evaluationController = new EvaluationController(
    new BidEvaluationUseCase(authorize, evaluations, tenders, bids, setups, assignments, reports, undefined, prepareAward, reevaluations, recorder, deliberations, authorities),
    new EvaluationSetupUseCase(authorize, setups, tenders, bids, assignments, () => clock.now, undefined, authorities),
    guard,
    options,
    reevaluation,
  );
  const committeeAssignmentController = new CommitteeAssignmentController(
    new CommitteeAssignmentUseCase(authorize, assignments, tenders, users, roles, reports, () => clock.now, undefined, recorder),
    guard,
    options,
  );
  const aiDecisionSupport = new AIDecisionSupportUseCase(authorize, analyses, tenders, bids, assignments, ai, () => clock.now);
  const aiTranslation: AITranslationInterface = { translateToAmharic: async ({ texts }) => texts };
  const aiAnalysisController = new AIAnalysisController(aiDecisionSupport, new TranslateAnalysisUseCase(aiDecisionSupport, aiTranslation), guard, options);
  const createContractFromAward = new CreateContractFromAwardUseCase(authorize, contracts, awards, awardDecisions, tenders, reports, bids, suppliers, users, () => clock.now, undefined, recorder);
  const contractController = new ContractController(
    new ContractAdministrationUseCase(authorize, contracts, milestones, amendments, suppliers, () => clock.now, undefined, recorder),
    new SupplierPerformanceUseCase(authorize, contracts, performance, suppliers, () => clock.now),
    guard,
    options,
    createContractFromAward,
  );
  const assignAuthority = new AssignAwardApprovalAuthorityUseCase(users, roles, tenders, authorities, delegatingPolicy, () => clock.now);
  const revokeAuthority = new RevokeAwardApprovalAuthorityUseCase(users, roles, authorities, delegatingPolicy, () => clock.now);
  const recordAffiliation = new RecordSupplierAffiliationUseCase(users, roles, suppliers, affiliations, delegatingPolicy, () => clock.now);
  const awardAuthorityController = new AwardAuthorityController(new GetAwardApprovalAuthorityUseCase(authorize, authorities, users, roles, tenders, () => clock.now), guard, options, assignAuthority, revokeAuthority);
  const awardController = new AwardController(new GetAwardUseCase(authorize, tenders, assignments, awards, awardDecisions, authorities), new ListAwardsUseCase(authorize, tenders, assignments, awards, authorities), guard, options, decideAward);
  const bidController = new BidController(new BidSubmissionUseCase(authorize, bids, tenders, suppliers, () => clock.now, undefined, assignments, recorder), guard, options);
  const approvers = new AwardApproverDirectory(authorities, new ValidateAwardApprovalAuthorityUseCase(users, roles, tenders, authorities, () => clock.now), conflictValidator);
  const resolver = new NotificationRecipientResolver(authorize, tenders, bids, suppliers, awards, contracts, milestones, assignments, approvers);
  const notificationUseCase = new NotificationUseCase(notifications, () => clock.now);
  const notificationController = new NotificationController(notificationUseCase, guard, options);
  const runner = (policy?: Partial<import("@/usecases/notification/ProcessWorkflowEventsUseCase").NotificationProcessingPolicy>) =>
    new ProcessWorkflowEventsUseCase(workflowEvents, notifications, resolver, recorder, milestones, contracts, { ...DEFAULT_NOTIFICATION_POLICY, ...policy }, () => clock.now, undefined, assignments);
  const authenticationController = new AuthenticationController(
    new RegisterSupplierUseCase(users, roles, passwords),
    new LoginUseCase(users, roles, passwords, tokenService),
    new LogoutUseCase(tokenService),
    sessionAuthenticator,
    { cookie, allowedOrigin, logger },
  );
  installContainer({ authenticationController, evaluationController, committeeAssignmentController, bidController, aiAnalysisController, contractController, awardAuthorityController, awardController, notificationController } as unknown as Container);
  return { guard, options, authenticationController, authorize, workflowEvents, notifications, recorder, recorderWarnings, resolver, notificationUseCase, notificationController, runner, users, roles, suppliers, tenders, bids, evaluations, assignments, setups, reports, reevaluations, deliberations, reevaluationAudit, reevaluation, analyses, awards, awardDecisions, prepareAward, decideAward, createContractFromAward, authorities, affiliations, authorityPolicy, conflictValidator, recordAffiliation, auditEvents, contracts, milestones, amendments, performance, ai, passwords, clock, loggedErrors, dispose: () => uninstallContainer() };
}
