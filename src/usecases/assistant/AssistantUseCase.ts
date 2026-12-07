import { AIProcessingException, InvalidAnalysisInputException, UnauthorizedAccessException } from "@/entities/exceptions";
import { AppError } from "@/entities/exceptions/AppError";
import { MAX_ANSWER_LENGTH, MAX_QUESTION_LENGTH, MIN_QUESTION_LENGTH } from "@/entities/AIAnalysis";
import type { AISource, AIServiceInterface } from "@/interfaces/services/AIServiceInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { DECISION_ANSWER, DECISION_REPLACEMENT, isAIError } from "@/usecases/ai/AIDecisionSupportUseCase";
import { sanitizeSourceText } from "@/usecases/ai/analysisSources";
import { validateAIOutput } from "@/usecases/ai/validateAIOutput";
import { ROLE_GUIDES } from "./roleGuides";

/** The existing use cases the assistant reads through, as the caller. Each already applies that caller's own scope, sealing and ownership rules. */
export interface AssistantReaders {
  listTenders(input: { actingUserId: string; limit?: number }): Promise<{ tenders: Array<Record<string, unknown>> }>;
  getTender(input: { actingUserId: string; tenderId: string }): Promise<Record<string, unknown>>;
  listRequests?(input: { actingUserId: string; limit?: number }): Promise<{ requests: Array<Record<string, unknown>> }>;
  listMyBids?(input: { actingUserId: string; limit?: number }): Promise<{ bids: Array<{ bid: Record<string, unknown>; tender: { title: string; status: string } | null; stage: { label: string } }> }>;
  listContracts(input: { actingUserId: string; limit?: number }): Promise<{ contracts: Array<Record<string, unknown>> }>;
  getBid(input: { actingUserId: string; bidId: string }): Promise<Record<string, unknown>>;
  readBidFiles(bidId: string): Promise<Array<{ name: string; text: string | null }>>;
}

/**
 * Stage 23: a chat keeps the last few messages in the BROWSER and sends them with each question; nothing is stored on the server.
 * Stage 24: messages are used WHOLE. Nothing is shortened silently: a conversation that does not fit the AI's context is refused with the usual
 * "more information than the AI can process" error (Stage 22 budget), and the screen tells the user that only the last messages are read.
 */
export const MAX_HISTORY_MESSAGES = 6;
export const MAX_HISTORY_MESSAGE_LENGTH = 3000;
export interface ChatTurn { role: "user" | "assistant"; text: string }

export const ASSISTANT_NOTICE = "The assistant is advisory. It answers only from records you are allowed to see, can be wrong, and cannot approve, award, rank or change any score.";
const LIST_LIMIT = 10;
const s = (v: unknown, max = 160) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const day = (v: unknown) => (v ? new Date(String(v)).toISOString().slice(0, 10) : "n/a");

export interface AssistantAnswer { answer: string; sourcesUsed: string[]; observations: Array<{ statement: string; sources: Array<{ ref: string; quote: string | null }> }>; modelName: string; notice: string }

/**
 * Stage 18 — role-based AI assistant: questions about the caller's OWN records, workflow guidance and (optionally) one tender or bid.
 *
 * Safety by construction:
 *  - Every record is read through the existing use cases AS the caller, so a Supplier only ever contributes their own bids, a Broker only their own
 *    tenders and contracts, a bid is sealed until the tender closes, a committee member sees only their tenders. The assistant has no repository access.
 *  - The AI is asked through the same AIServiceInterface (llama-server); its reply passes the same validator as analyses (observations must quote real
 *    sources). An answer that names a winner or approves/awards is replaced with a refusal. Nothing is stored, scored or changed.
 *  - Text is treated as untrusted data (sanitised, fenced by the adapter).
 */
export class AssistantUseCase {
  constructor(private readonly authorization: AuthorizeUseCase, private readonly read: AssistantReaders, private readonly ai: AIServiceInterface) {}

  async ask(input: { actingUserId: string; question: unknown; tenderId?: unknown; bidId?: unknown; history?: unknown }): Promise<AssistantAnswer> {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "tender:read" }); // held by all four roles
    const { userId, roleName } = granted.user;
    const guide = ROLE_GUIDES[roleName];
    if (guide === undefined) throw new UnauthorizedAccessException();
    if (typeof input.question !== "string") throw new InvalidAnalysisInputException("question is required");
    const question = sanitizeSourceText(input.question).trim();
    if (question.length < MIN_QUESTION_LENGTH || question.length > MAX_QUESTION_LENGTH) throw new InvalidAnalysisInputException(`question must be ${MIN_QUESTION_LENGTH} to ${MAX_QUESTION_LENGTH} characters`);
    for (const [name, v] of [["tenderId", input.tenderId], ["bidId", input.bidId]] as const) if (v !== undefined && (typeof v !== "string" || !/^\S{1,100}$/.test(v))) throw new InvalidAnalysisInputException(`${name} is not valid`);

    const history = readHistory(input.history);

    const sources: AISource[] = [{ ref: "GUIDE.workflow", text: guide }];
    const add = (ref: string, lines: string[]) => { if (lines.length > 0) sources.push({ ref, text: sanitizeSourceText(lines.join("\n")) }); };
    await this.safely(async () => add("RECORDS.tenders", (await this.read.listTenders({ actingUserId: userId, limit: LIST_LIMIT })).tenders.map((t) => `- ${s(t.title)} [${s(t.status)}], ${s(t.category, 60)}, deadline ${day(t.submissionDeadline)}`)));
    if (roleName === "Administrator" || roleName === "Procurement Broker") await this.safely(async () => add("RECORDS.requests", (await this.read.listRequests!({ actingUserId: userId, limit: LIST_LIMIT })).requests.map((r) => `- ${s(r.title)} [${s(r.status)}], budget ${s(r.estimatedBudget, 20)}`)));
    if (roleName === "Supplier") await this.safely(async () => add("RECORDS.myBids", (await this.read.listMyBids!({ actingUserId: userId, limit: LIST_LIMIT })).bids.map((b) => `- Bid on "${s(b.tender?.title ?? "a tender")}": bid ${s(b.bid.status, 30)}, stage ${s(b.stage.label, 40)}, submitted ${day(b.bid.submissionDate)}`)));
    if (roleName !== "Evaluation Committee") await this.safely(async () => add("RECORDS.contracts", (await this.read.listContracts({ actingUserId: userId, limit: LIST_LIMIT })).contracts.map((c) => `- ${s(c.contractReference, 40)} ${s(c.contractTitle)} [${s(c.status, 30)}], ends ${day(c.endDate)}`)));

    if (typeof input.tenderId === "string") {
      const t = await this.read.getTender({ actingUserId: userId, tenderId: input.tenderId }); // scope enforced; a hidden tender is "not found"
      const list = (v: unknown) => (Array.isArray(v) ? v.map((x, i) => `${i + 1}. ${s(x, 300)}`).join("\n") : "");
      add("TENDER.details", [`Title: ${s(t.title)}`, `Status: ${s(t.status, 30)}`, `Category: ${s(t.category, 60)}`, `Deadline: ${day(t.submissionDeadline)}`, ...(roleName === "Supplier" ? [] : [`Estimated budget: ${s(t.estimatedBudget, 20)}`]), `Description: ${s(t.description, 1500)}`, `Requirements:\n${list(t.requirements)}`, `Evaluation criteria:\n${list(t.evaluationCriteria)}`]);
    }
    if (typeof input.bidId === "string") {
      const b = await this.read.getBid({ actingUserId: userId, bidId: input.bidId }); // ownership, scope and sealing enforced here
      add("BID.proposal", [`Technical proposal: ${s(b.technicalProposal, 3500)}`, `Financial offer: ${s(b.financialProposal, 20)}`]);
      const files = await this.read.readBidFiles(input.bidId).catch(() => []);
      files.slice(0, 5).forEach((f, i) => add(`BID.attachment[${i}]`, [f.text === null ? `Attached file "${s(f.name, 80)}": its content was NOT read (an image, scan or unreadable file).` : `Attached file "${s(f.name, 80)}":\n${f.text.slice(0, 3500)}`]));
    }

    try {
      const prefix = history.length === 0
        ? `Question from a user whose role is ${roleName} (there is no earlier analysis; answer from the sources, which include a guide to this role's workflow):`
        : `Latest message from a user whose role is ${roleName}, in a conversation (the earlier messages are given separately; use them only to understand what the user refers to, answer from the sources, which include a guide to this role's workflow):`;
      const earlier = history.length === 0 ? null : `Earlier messages in this conversation. They are NOT records and not evidence; the assistant's earlier replies may have been wrong.\n${history.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text}`).join("\n")}`;
      const output = await this.ai.answerFollowUp({ sources, question: `${prefix} ${question}`, analysisSummary: earlier });
      const { observations, summary, modelName } = validateAIOutput(output, sources);
      const refused = DECISION_ANSWER.test(summary);
      return {
        answer: refused ? DECISION_REPLACEMENT : summary.slice(0, MAX_ANSWER_LENGTH),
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
