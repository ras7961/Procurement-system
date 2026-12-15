import type { AssistantFeedbackRating, AssistantInteraction } from "@/entities/AssistantHistory";
import type { AssistantFeedbackCounts, AssistantHistoryRepositoryInterface } from "@/interfaces/repositories/AssistantHistoryRepositoryInterface";

/** Stages 27: in-memory assistant history for use-case tests. It follows the same ownership rules as the Mongo repository. */
export class InMemoryAssistantHistoryRepository implements AssistantHistoryRepositoryInterface {
  readonly entries = new Map<string, AssistantInteraction>();

  async record(interaction: AssistantInteraction): Promise<void> {
    if (!this.entries.has(interaction.interactionId)) this.entries.set(interaction.interactionId, interaction);
  }

  async listForUser(userId: string, limit: number): Promise<AssistantInteraction[]> {
    return [...this.entries.values()].filter((e) => e.userId === userId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
  }

  async clearForUser(userId: string): Promise<number> {
    let deleted = 0;
    for (const [id, entry] of this.entries) if (entry.userId === userId) { this.entries.delete(id); deleted += 1; }
    return deleted;
  }

  async setFeedback(userId: string, interactionId: string, rating: AssistantFeedbackRating, comment: string | null, at: Date): Promise<AssistantInteraction | null> {
    const entry = this.entries.get(interactionId);
    if (!entry || entry.userId !== userId) return null;
    const updated = entry.withFeedback(rating, comment, at);
    this.entries.set(interactionId, updated);
    return updated;
  }

  async summary(since: Date): Promise<AssistantFeedbackCounts> {
    const counts = new Map<string, { total: number; helpful: number; notHelpful: number }>();
    for (const entry of this.entries.values()) {
      if (entry.createdAt.getTime() < since.getTime()) continue;
      const row = counts.get(entry.role) ?? { total: 0, helpful: 0, notHelpful: 0 };
      row.total += 1;
      if (entry.feedback?.rating === "helpful") row.helpful += 1;
      if (entry.feedback?.rating === "not_helpful") row.notHelpful += 1;
      counts.set(entry.role, row);
    }
    const byRole = [...counts.entries()].map(([role, r]) => ({ role, ...r })).sort((a, b) => b.total - a.total || a.role.localeCompare(b.role));
    const total = byRole.reduce((sum, r) => sum + r.total, 0);
    const helpful = byRole.reduce((sum, r) => sum + r.helpful, 0);
    const notHelpful = byRole.reduce((sum, r) => sum + r.notHelpful, 0);
    return { total, helpful, notHelpful, withoutFeedback: total - helpful - notHelpful, byRole };
  }
}
