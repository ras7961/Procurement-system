import { describe, expect, it } from "vitest";
import { ASSISTANT_HISTORY_RETENTION_DAYS, AssistantInteraction } from "@/entities/AssistantHistory";
import { AssistantHistoryNotFoundException, InvalidAssistantHistoryException, UnauthorizedAccessException } from "@/entities/exceptions";
import { ClearAssistantHistoryUseCase } from "@/usecases/assistant/history/ClearAssistantHistoryUseCase";
import { GetAssistantFeedbackSummaryUseCase } from "@/usecases/assistant/history/GetAssistantFeedbackSummaryUseCase";
import { GetAssistantHistoryUseCase } from "@/usecases/assistant/history/GetAssistantHistoryUseCase";
import { RecordAssistantFeedbackUseCase } from "@/usecases/assistant/history/RecordAssistantFeedbackUseCase";
import { RecordAssistantTurnUseCase } from "@/usecases/assistant/history/RecordAssistantTurnUseCase";
import { InMemoryAssistantHistoryRepository } from "../support/InMemoryAssistantHistoryRepository";
import { catchAsyncError } from "../support/fixtures";

const now = new Date("2026-01-15T10:00:00.000Z");
const later = new Date("2026-01-16T10:00:00.000Z");
const ids = (() => { let n = 0; return () => `turn-${++n}`; })();

function seed(repo: InMemoryAssistantHistoryRepository, userId: string, role: string, at: Date, id: string) {
  repo.entries.set(id, AssistantInteraction.create({ interactionId: id, userId, role, question: "How do I publish?", answer: "Open the tender and publish.", sourcesUsed: ["GUIDE.pages"], nextStepsCount: 1, now: at }));
}

describe("AssistantInteraction entity", () => {
  it("sets a 90-day expiry and validates the fields", () => {
    const i = AssistantInteraction.create({ interactionId: "i1", userId: "u1", role: "Supplier", question: "What next?", answer: "Check your bid.", sourcesUsed: ["GUIDE.workflow"], nextStepsCount: 1, now });
    expect(i.expiresAt.getTime() - i.createdAt.getTime()).toBe(ASSISTANT_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    expect(i.feedback).toBeNull();
    expect(JSON.stringify(i.toJSON())).not.toContain("u1");
    expect(() => AssistantInteraction.create({ interactionId: "i", userId: "u", role: "", question: "q", answer: "a", sourcesUsed: [], nextStepsCount: 0, now })).toThrow(InvalidAssistantHistoryException);
    expect(() => i.withFeedback("great" as never, null, now)).toThrow(InvalidAssistantHistoryException);
    expect(() => i.withFeedback("helpful", "x".repeat(501), now)).toThrow(InvalidAssistantHistoryException);
  });
});

describe("RecordAssistantTurnUseCase", () => {
  it("saves a turn for the acting user only and does not save an empty answer", async () => {
    const repo = new InMemoryAssistantHistoryRepository();
    const useCase = new RecordAssistantTurnUseCase(repo, () => now, ids);
    const saved = await useCase.execute({ actingUserId: "u1", roleName: "Procurement Broker", question: "What next?", answer: "Open the tender.", sourcesUsed: ["GUIDE.pages"], nextStepsCount: 2 });
    expect(saved.interactionId).toBe("turn-1");
    expect([...repo.entries.values()][0]!.userId).toBe("u1");
    expect(await useCase.execute({ actingUserId: "u1", roleName: "Procurement Broker", question: "q", answer: "  ", sourcesUsed: [], nextStepsCount: 0 })).toEqual({ interactionId: null });
  });
  it("caps stored sizes before saving", async () => {
    const repo = new InMemoryAssistantHistoryRepository();
    const saved = await new RecordAssistantTurnUseCase(repo, () => now, ids).execute({ actingUserId: "u1", roleName: "Supplier", question: "q".repeat(900), answer: "a".repeat(9000), sourcesUsed: Array.from({ length: 30 }, (_, i) => `SRC.${i}`), nextStepsCount: 99 });
    const entry = repo.entries.get(saved.interactionId!)!;
    expect(entry.question.length).toBe(500);
    expect(entry.answer.length).toBe(8000);
    expect(entry.sourcesUsed).toHaveLength(20);
    expect(entry.nextStepsCount).toBe(10);
  });
});

describe("history, clear and feedback", () => {
  it("lists only the caller's own turns, newest first, without their user id", async () => {
    const repo = new InMemoryAssistantHistoryRepository();
    seed(repo, "u1", "Supplier", now, "a"); seed(repo, "u1", "Supplier", later, "b"); seed(repo, "u2", "Supplier", later, "c");
    const result = await new GetAssistantHistoryUseCase(repo).execute({ actingUserId: "u1" });
    expect(result.interactions.map((i) => i.interactionId)).toEqual(["b", "a"]);
    expect(result.retentionDays).toBe(ASSISTANT_HISTORY_RETENTION_DAYS);
    expect(JSON.stringify(result)).not.toContain("u1");
  });
  it("clears only the caller's turns", async () => {
    const repo = new InMemoryAssistantHistoryRepository();
    seed(repo, "u1", "Supplier", now, "a"); seed(repo, "u2", "Supplier", now, "b");
    expect(await new ClearAssistantHistoryUseCase(repo).execute({ actingUserId: "u1" })).toMatchObject({ deleted: 1, retentionDays: 90 });
    expect(repo.entries.has("b")).toBe(true);
  });
  it("rates only the caller's own turn and replaces an earlier rating", async () => {
    const repo = new InMemoryAssistantHistoryRepository();
    seed(repo, "u1", "Supplier", now, "a");
    const rate = new RecordAssistantFeedbackUseCase(repo, () => later);
    expect((await rate.execute({ actingUserId: "u1", interactionId: "a", rating: "helpful", comment: "Clear" })).feedback).toMatchObject({ rating: "helpful", comment: "Clear" });
    expect((await rate.execute({ actingUserId: "u1", interactionId: "a", rating: "not_helpful" })).feedback).toMatchObject({ rating: "not_helpful", comment: null });
    expect(await catchAsyncError(() => rate.execute({ actingUserId: "u2", interactionId: "a", rating: "helpful" }))).toBeInstanceOf(AssistantHistoryNotFoundException);
    expect(await catchAsyncError(() => rate.execute({ actingUserId: "u1", interactionId: "a", rating: "meh" }))).toBeInstanceOf(InvalidAssistantHistoryException);
  });
});

describe("GetAssistantFeedbackSummaryUseCase", () => {
  it("counts by rating and role over the window, excluding older turns, with no identity", async () => {
    const repo = new InMemoryAssistantHistoryRepository();
    seed(repo, "u1", "Supplier", now, "a"); seed(repo, "u2", "Supplier", later, "b"); seed(repo, "u3", "Procurement Broker", later, "c"); seed(repo, "u4", "Supplier", new Date("2025-10-01T00:00:00.000Z"), "old");
    await new RecordAssistantFeedbackUseCase(repo, () => later).execute({ actingUserId: "u1", interactionId: "a", rating: "helpful" });
    await new RecordAssistantFeedbackUseCase(repo, () => later).execute({ actingUserId: "u3", interactionId: "c", rating: "not_helpful" });
    const authorize = { execute: async () => ({ user: { userId: "admin" } }) } as never;
    const summary = await new GetAssistantFeedbackSummaryUseCase(authorize, repo, () => later).execute({ actingUserId: "admin", days: 30 });
    expect(summary).toMatchObject({ windowDays: 30, total: 3, helpful: 1, notHelpful: 1, withoutFeedback: 1 });
    expect(summary.byRole).toEqual([{ role: "Supplier", total: 2, helpful: 1, notHelpful: 0 }, { role: "Procurement Broker", total: 1, helpful: 0, notHelpful: 1 }]);
    expect(JSON.stringify(summary)).not.toMatch(/u[1-4]|question|answer/);
  });
  it("refuses a caller without user:manage and clamps the window", async () => {
    const repo = new InMemoryAssistantHistoryRepository();
    const deny = { execute: async () => { throw new UnauthorizedAccessException(); } } as never;
    expect(await catchAsyncError(() => new GetAssistantFeedbackSummaryUseCase(deny, repo).execute({ actingUserId: "x" }))).toBeInstanceOf(UnauthorizedAccessException);
    const allow = { execute: async () => ({ user: { userId: "admin" } }) } as never;
    const summary = await new GetAssistantFeedbackSummaryUseCase(allow, repo, () => later).execute({ actingUserId: "admin", days: 999 });
    expect(summary.windowDays).toBe(90);
  });
});
