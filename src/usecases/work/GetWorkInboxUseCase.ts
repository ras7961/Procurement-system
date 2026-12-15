import type { RoleName } from "@/entities/Role";
import { MAX_WORK_ITEMS, workSectionLabel, type WorkBadge, type WorkInbox } from "@/entities/WorkInbox";
import type { WorkInboxRepositoryInterface } from "@/interfaces/repositories/WorkInboxRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

const MAX_SUMMARY_SECTIONS = 4;

/**
 * Reads what is awaiting the signed-in user's action. The role comes from storage (never from the request); the repository applies the per-role
 * rule. The summary is built deterministically from the counts, so it can never invent work or add advice. Read-only.
 */
export class GetWorkInboxUseCase {
  constructor(private readonly authorization: AuthorizeUseCase, private readonly repository: WorkInboxRepositoryInterface) {}

  async execute(input: { actingUserId: string; now?: Date }): Promise<WorkInbox> {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "tender:read" });
    const now = input?.now ?? new Date();
    const snapshot = await this.repository.inbox({ userId: granted.user.userId, roleName: granted.user.roleName as RoleName }, now, MAX_WORK_ITEMS);

    const badges: WorkBadge[] = Object.entries(snapshot.counts)
      .filter(([, count]) => count > 0)
      .map(([sectionHref, count]) => ({ sectionHref, label: workSectionLabel(sectionHref), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    const items = [...snapshot.items]
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, MAX_WORK_ITEMS)
      .map((row) => ({ sectionHref: row.sectionHref, href: row.href, title: row.title, updatedAt: row.updatedAt.toISOString() }));
    const totalAwaiting = badges.reduce((sum, badge) => sum + badge.count, 0);

    return { badges, items, totalAwaiting, summary: summarise(badges, totalAwaiting), refreshedAt: now.toISOString() };
  }
}

function summarise(badges: readonly WorkBadge[], total: number): string {
  if (total === 0) return "Nothing is awaiting your action right now.";
  const parts = badges.slice(0, MAX_SUMMARY_SECTIONS).map((badge) => `${badge.count} ${badge.label.toLowerCase()}`);
  const joined = parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `You have ${total} ${total === 1 ? "item" : "items"} awaiting your action: ${joined}.`;
}
