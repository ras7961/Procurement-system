import { workSectionLabel, type WorkInboxSnapshot } from "@/entities/WorkInbox";

/** Room left for the notification prefix: the stored message is cut at 300 characters anyway. */
const MAX_DETAIL_LENGTH = 240;
const MAX_SECTIONS = 3;

const startOfDay = (now: Date): number => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

/**
 * A short, deterministic briefing for the account owner: what is awaiting their action today, plus how much of that was already open before today
 * ("left from yesterday"). It is built from stored work-inbox counts only, so it can never invent work, scores or advice. Read-only.
 */
export function buildDailyBriefing(snapshot: WorkInboxSnapshot, now: Date): string {
  const active = Object.entries(snapshot.counts)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = active.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return "Nothing is awaiting your action today.";

  const parts = active.slice(0, MAX_SECTIONS).map(([href, count]) => `${count} ${workSectionLabel(href).toLowerCase()}`);
  const joined = parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  const today = `${total} ${total === 1 ? "item" : "items"} awaiting your action: ${joined}`;

  const cutoff = startOfDay(now);
  const leftover = snapshot.items.filter((item) => item.updatedAt.getTime() < cutoff);
  const before = leftover.length === 0
    ? ""
    : ` Left from before today: ${leftover.length}${leftover[0] ? ` (e.g. ${leftover[0].title})` : ""}.`;

  return `${today}.${before}`.slice(0, MAX_DETAIL_LENGTH);
}
