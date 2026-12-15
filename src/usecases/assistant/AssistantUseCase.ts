import { AIProcessingException, InvalidAnalysisInputException, UnauthorizedAccessException } from "@/entities/exceptions";
import { AppError } from "@/entities/exceptions/AppError";
import { MAX_ANSWER_LENGTH, MAX_QUESTION_LENGTH, MIN_QUESTION_LENGTH } from "@/entities/AIAnalysis";
import type { AINextStep, AIServiceInterface } from "@/interfaces/services/AIServiceInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { DECISION_ANSWER, DECISION_REPLACEMENT, isAIError } from "@/usecases/ai/AIDecisionSupportUseCase";
import { sanitizeSourceText } from "@/usecases/ai/analysisSources";
import { validateAIOutput } from "@/usecases/ai/validateAIOutput";
import { isAllowedAssistantHref } from "./allowedRoutes";
import { awardLines, assignmentLines, delayRiskLines, evaluationProgressLines, joinLines, notificationLines, overdueMilestoneLines, priceInsightLines, workInboxLines } from "./contextBuilders";
import { selectContext, type ContextSection } from "./retrieval";
import { SYSTEM_KNOWLEDGE, renderPages, renderPlaybook } from "./systemKnowledge";

/** The existing use cases the assistant reads through, as the caller. Each already applies that caller's own scope, sealing and ownership rules. */
export interface AssistantReaders {
  listTenders(input: { actingUserId: string; limit?: number }): Promise<{ tenders: Array<Record<string, unknown>> }>;
  getTender(input: { actingUserId: string; tenderId: string }): Promise<Record<string, unknown>>;
  listRequests?(input: { actingUserId: string; limit?: number }): Promise<{ requests: Array<Record<string, unknown>> }>;
  listMyBids?(input: { actingUserId: string; limit?: number }): Promise<{ bids: Array<{ bid: Record<string, unknown>; tender: { title: string; status: string } | null; stage: { label: string } }> }>;
  listContracts(input: { actingUserId: string; limit?: number }): Promise<{ contracts: Array<Record<string, unknown>> }>;
  getBid(input: { actingUserId: string; bidId: string }): Promise<Record<string, unknown>>;
  readBidFiles(bidId: string): Promise<Array<{ name: string; text: string | null }>>;
  /** Stage 27: the caller's own "awaiting action" inbox (read-only, role-scoped by the use case). */
  getWorkInbox?(input: { actingUserId: string }): Promise<Record<string, unknown>>;
  /** Stage 27: the caller's own notifications (the repository is scoped by user id). */
  listNotifications?(input: { actingUserId: string; unreadOnly?: boolean; limit?: number }): Promise<Record<string, unknown>>;
  /** Stage 27: awards the caller may see (visibility is decided inside the use case). */
  listAwards?(input: { actingUserId: string; status?: string; limit?: number }): Promise<Record<string, unknown>>;
  /** Stage 27: a committee member's active assignments. */
  listMyAssignments?(input: { actingUserId: string }): Promise<Record<string, unknown>>;
  /** Stage 27: committee progress of one tender (scope and sealing enforced by the use case). */
  getEvaluationProgress?(input: { actingUserId: string; tenderId: string }): Promise<Record<string, unknown>>;
  /** Stage 27: overdue milestones on active contracts the caller may see. */
  getOverdueMilestones?(input: { actingUserId: string }): Promise<Record<string, unknown>>;
  /** Stage 27: advisory delay risk for Admin/Broker (scope enforced by the use case). */
  delayRisks?(input: { actingUserId: string }): Promise<Record<string, unknown>>;
  /** Stage 27: price indicators for one tender (Admin/Broker, sealed rules enforced). */
  priceInsights?(input: { actingUserId: string; tenderId: string }): Promise<Record<string, unknown>>;
}

/**
 * Stage 23: a chat keeps the last few messages in the BROWSER and sends them with each question; nothing is stored on the server.
 * Stage 24: messages are used WHOLE. Nothing is shortened silently: a conversation that does not fit the AI's context is refused with the usual
 * "more information than the AI can process" error (Stage 22 budget), and the screen tells the user that only the last messages are read.
 * Stage 27: answers may include structured, clickable next steps (validated internal routes) and blockers.
 */
export const MAX_HISTORY_MESSAGES = 6;
export const MAX_HISTORY_MESSAGE_LENGTH = 3000;
export const MAX_NEXT_STEPS = 10;
export interface ChatTurn { role: "user" | "assistant"; text: string }

export const ASSISTANT_NOTICE = "The assistant is advisory. It answers only from records you are allowed to see, can be wrong, and cannot approve, award, rank or change any score. Next steps are suggestions; check the records and your permissions.";
const LIST_LIMIT = 10;
const s = (v: unknown, max = 160) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const day = (v: unknown) => {
  if (v === undefined || v === null || v === "") return "n/a";
  const date = new Date(String(v));
  return Number.isNaN(date.getTime()) ? "n/a" : date.toISOString().slice(0, 10);
};

export interface AssistantAnswer {
  answer: string;
  nextSteps: AINextStep[];
  blockers: string[];
  sourcesUsed: string[];
  observations: Array<{ statement: string; sources: Array<{ ref: string; quote: string | null }> }>;
  modelName: string;
  notice: string;
}

/** Priority of each context section: lower is more important and is included first when the context cap is reached. */
const PRIORITY = { guide: 0, pages: 1, focus: 10, work: 20, notifications: 25, tasks: 30, progress: 35, insights: 40, lists: 60 } as const;

/**
 * Stage 18 — role-based AI assistant: questions about the caller's OWN records, workflow guidance and (optionally) one tender or bid.
 *
 * Safety by construction:
 *  - Every record is read through the existing use cases AS the caller, so a Supplier only ever contributes their own bids, a Broker only their own
 *    tenders and contracts, a bid is sealed until the tender closes, a committee member sees only their tenders. The assistant has no repository access.
 *  - The AI is asked through the same AIServiceInterface (llama-server); its reply passes the same validator as analyses (observations must quote real
 *    sources). An answer that names a winner or approves/awards is replaced with a refusal. Nothing is scored or changed.
 *  - Next steps are only kept when their href is an allow-listed internal route, so a model cannot send the user to an invented or external link.
 *  - Text is treated as untrusted data (sanitised, fenced by the adapter).
 */
export class AssistantUseCase {
  constructor(private readonly authorization: AuthorizeUseCase, private readonly read: AssistantReaders, private readonly ai: AIServiceInterface, private readonly now: () => Date = () => new Date()) {}

  async ask(input: { actingUserId: string; question: unknown; tenderId?: unknown; bidId?: unknown; history?: unknown }): Promise<AssistantAnswer> {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "tender:read" }); // held by all four roles
    const { userId, roleName } = granted.user;
    const knowledge = SYSTEM_KNOWLEDGE[roleName];
    if (knowledge === undefined) throw new UnauthorizedAccessException();
    if (typeof input.question !== "string") throw new InvalidAnalysisInputException("question is required");
    const question = sanitizeSourceText(input.question).trim();
    if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) throw new InvalidAnalysisInputException(`question must be ${MIN_QUESTION_LENGTH} to ${MAX_QUESTION_LENGTH} characters`);
    for (const [name, v] of [["tenderId", input.tenderId], ["bidId", input.bidId]] as const) if (v !== undefined && (typeof v !== "string" || !/^\S{1,100}$/.test(v))) throw new InvalidAnalysisInputException(`${name} is not valid`);

    const history = readHistory(input.history);
    const sections: ContextSection[] = [];
    const add = (ref: string, priority: number, lines: string[]) => { const text = joinLines(lines); if (text !== null) sections.push({ ref, priority, text }); };

    // The playbook first: how this role works and what each screen can do.
    add("GUIDE.workflow", PRIORITY.guide, [renderPlaybook(roleName)]);
    add("GUIDE.pages", PRIORITY.pages, [renderPages(roleName)]);

    // A focused tender or bid is the most specific thing the user asked about.
    if (typeof input.tenderId === "string") {
      const t = await this.read.getTender({ actingUserId: userId, tenderId: input.tenderId }); // scope enforced; a hidden tender is "not found"
      const list = (v: unknown) => (Array.isArray(v) ? v.map((x, i) => `${i + 1}. ${s(x, 300)}`).join("\n") : "");
      const pages = [`Page: /tenders/${input.tenderId}`];
      if (roleName !== "Supplier") pages.push(`Bids page: /tenders/${input.tenderId}/bids`, `Analysis page: /tenders/${input.tenderId}/analysis`);
      if (roleName === "Procurement Broker" || roleName === "Evaluation Committee") pages.push(`Evaluation page: /tenders/${input.tenderId}/evaluation`);
      add("TENDER.details", PRIORITY.focus, [`Title: ${s(t.title)}`, `Status: ${s(t.status, 30)}`, `Category: ${s(t.category, 60)}`, `Deadline: ${day(t.submissionDeadline)}`, ...(roleName === "Supplier" ? [] : [`Estimated budget: ${s(t.estimatedBudget, 20)}`]), ...pages, `Description: ${s(t.description, 1500)}`, `Requirements:\n${list(t.requirements)}`, `Evaluation criteria:\n${list(t.evaluationCriteria)}`]);
    }
    if (typeof input.bidId === "string") {
      const b = await this.read.getBid({ actingUserId: userId, bidId: input.bidId }); // ownership, scope and sealing enforced here
      add("BID.proposal", PRIORITY.focus, [`Page: /bids/${input.bidId}`, `Technical proposal: ${s(b.technicalProposal, 3500)}`, `Financial offer: ${s(b.financialProposal, 20)}`]);
      const files = await this.read.readBidFiles(input.bidId).catch(() => []);
      files.slice(0, 5).forEach((f, i) => add(`BID.attachment[${i}]`, PRIORITY.focus, [f.text === null ? `Attached file "${s(f.name, 80)}": its content was NOT read (an image, scan or unreadable file).` : `Attached file "${s(f.name, 80)}":\n${f.text.slice(0, 3500)}`]));
    }

    // What is awaiting the user today, and the state of their work.
    const now = this.now();
    if (this.read.getWorkInbox) await this.safely(async () => add("WORK.inbox", PRIORITY.work, workInboxLines(await this.read.getWorkInbox!({ actingUserId: userId }), now)));
    if (this.read.listNotifications) await this.safely(async () => add("NOTIFICATIONS.recent", PRIORITY.notifications, notificationLines(await this.read.listNotifications!({ actingUserId: userId, unreadOnly: true, limit: 8 }))));
    if (this.read.getOverdueMilestones) await this.safely(async () => add("MILESTONES.overdue", PRIORITY.tasks, overdueMilestoneLines(await this.read.getOverdueMilestones!({ actingUserId: userId }))));
    if (this.read.listAwards) await this.safely(async () => add("AWARDS.pending", PRIORITY.tasks, awardLines(await this.read.listAwards!({ actingUserId: userId, status: "PendingApproval", limit: 20 }))));
    if (roleName === "Evaluation Committee" && this.read.listMyAssignments) await this.safely(async () => add("COMMITTEE.assignments", PRIORITY.tasks, assignmentLines(await this.read.listMyAssignments!({ actingUserId: userId }))));
    if (typeof input.tenderId === "string" && roleName !== "Supplier" && this.read.getEvaluationProgress) await this.safely(async () => add("EVALUATION.progress", PRIORITY.progress, evaluationProgressLines(await this.read.getEvaluationProgress!({ actingUserId: userId, tenderId: input.tenderId as string }))));
    if ((roleName === "Administrator" || roleName === "Procurement Broker") && this.read.delayRisks) await this.safely(async () => add("CONTRACTS.delayRisk", PRIORITY.progress, delayRiskLines(await this.read.delayRisks!({ actingUserId: userId }))));
    if (typeof input.tenderId === "string" && (roleName === "Administrator" || roleName === "Procurement Broker") && this.read.priceInsights) await this.safely(async () => add("PRICE.insights", PRIORITY.insights, priceInsightLines(await this.read.priceInsights!({ actingUserId: userId, tenderId: input.tenderId as string }))));

    // The existing shallow lists stay as a fallback, at the lowest priority.
    await this.safely(async () => add("RECORDS.tenders", PRIORITY.lists, (await this.read.listTenders({ actingUserId: userId, limit: LIST_LIMIT })).tenders.map((t) => `- ${s(t.title)} [${s(t.status)}], ${s(t.category, 60)}, deadline ${day(t.submissionDeadline)} (open /tenders/${s(t.tenderId, 60)})`)));
    if (roleName === "Administrator" || roleName === "Procurement Broker") await this.safely(async () => add("RECORDS.requests", PRIORITY.lists, (await this.read.listRequests!({ actingUserId: userId, limit: LIST_LIMIT })).requests.map((r) => `- ${s(r.title)} [${s(r.status)}], budget ${s(r.estimatedBudget, 20)} (open /requests/${s(r.requestId, 60)})`)));
    if (roleName === "Supplier") await this.safely(async () => add("RECORDS.myBids", PRIORITY.lists, (await this.read.listMyBids!({ actingUserId: userId, limit: LIST_LIMIT })).bids.map((b) => `- Bid on "${s(b.tender?.title ?? "a tender")}": bid ${s(b.bid.status, 30)}, stage ${s(b.stage.label, 40)}, submitted ${day(b.bid.submissionDate)} (open /bids/${s(b.bid.bidId, 60)})`)));
    if (roleName !== "Evaluation Committee") await this.safely(async () => add("RECORDS.contracts", PRIORITY.lists, (await this.read.listContracts({ actingUserId: userId, limit: LIST_LIMIT })).contracts.map((c) => `- ${s(c.contractReference, 40)} ${s(c.contractTitle)} [${s(c.status, 30)}], ends ${day(c.endDate)} (open /contracts/${s(c.contractId, 60)})`)));

    const { sources } = selectContext(sections);

    try {
      const prefix = history.length === 0
        ? `Question from a user whose role is ${roleName}. Answer from the sources, which include a playbook of this system's pages and actions for this role:`
        : `Latest message from a user whose role is ${roleName}, in a conversation (the earlier messages are given separately; use them only to understand what the user refers to, answer from the sources, which include a playbook of this system's pages and actions for this role):`;
      const earlier = history.length === 0 ? null : `Earlier messages in this conversation. They are NOT records and not evidence; the assistant's earlier replies may have been wrong.\n${history.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text}`).join("\n")}`;
      const output = await this.ai.assistantGuidance({ sources, question: `${prefix} ${question}`, analysisSummary: earlier, roleName });
      const { observations, summary, modelName } = validateAIOutput(output, sources);
      const refused = DECISION_ANSWER.test(summary);
      return {
        answer: refused ? DECISION_REPLACEMENT : summary.slice(0, MAX_ANSWER_LENGTH),
        nextSteps: refused ? [] : keepNextSteps(output.nextSteps),
        blockers: refused ? [] : keepBlockers(output.blockers),
        sourcesUsed: sources.map((x) => x.ref),
        observations: refused ? [] : observations.map((o) => ({ statement: o.statement, sources: o.sources.map((r) => ({ ref: r.ref, quote: r.quote })) })),
        modelName, notice: ASSISTANT_NOTICE,
      };
    } catch (error) {
      if (error instanceof AppError && (isAIError(error) || error instanceof InvalidAnalysisInputException)) throw error;
      throw new AIProcessingException({ cause: error });
    }
  }

  /** A list the caller is not entitled to (or that fails) is simply left out of the context; it never stops the question. */
  private async safely(fn: () => Promise<void>): Promise<void> { try { await fn(); } catch { /* left out */ } }
}

/** Keep only well-formed next steps whose link is an internal allow-listed route. Invalid steps are dropped, not sent to the browser. */
export function keepNextSteps(raw: unknown): AINextStep[] {
  if (!Array.isArray(raw)) return [];
  const steps: AINextStep[] = [];
  for (const item of raw) {
    if (steps.length >= MAX_NEXT_STEPS) break;
    const step = item as Record<string, unknown> | null;
    if (step === null || typeof step !== "object") continue;
    const label = sanitizeSourceText(String(step.label ?? "")).trim().slice(0, 300);
    const where = sanitizeSourceText(String(step.where ?? "")).trim().slice(0, 200);
    const href = typeof step.href === "string" ? step.href.trim() : "";
    const priority = step.priority;
    if (label === "" || where === "" || !isAllowedAssistantHref(href)) continue;
    if (priority !== "now" && priority !== "today" && priority !== "soon") continue;
    const dueHint = typeof step.dueHint === "string" && step.dueHint.trim() !== "" ? sanitizeSourceText(step.dueHint).trim().slice(0, 200) : null;
    steps.push({ label, where, href, priority, dueHint });
  }
  return steps;
}

/** Keep short, non-empty blocker statements. */
export function keepBlockers(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => sanitizeSourceText(item).trim().slice(0, 500))
    .filter((item) => item !== "")
    .slice(0, 10);
}

/** The chat history from the browser is untrusted: it must be a short list of {role, text}; text is cleaned like any other user text. */
function readHistory(raw: unknown): ChatTurn[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_HISTORY_MESSAGES) throw new InvalidAnalysisInputException(`history must be a list of at most ${MAX_HISTORY_MESSAGES} messages`);
  return raw.map((item): ChatTurn => {
    const turn = item as { role?: unknown; text?: unknown } | null;
    if (turn === null || typeof turn !== "object" || (turn.role !== "user" && turn.role !== "assistant") || typeof turn.text !== "string") throw new InvalidAnalysisInputException("history is not valid");
    const text = sanitizeSourceText(turn.text).trim();
    if (text.length === 0 || text.length > MAX_HISTORY_MESSAGE_LENGTH) throw new InvalidAnalysisInputException("history is not valid");
    return { role: turn.role, text };
  });
}
