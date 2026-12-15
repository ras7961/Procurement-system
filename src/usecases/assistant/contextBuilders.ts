import { sanitizeSourceText } from "@/usecases/ai/analysisSources";

/**
 * Stage 27 — pure formatting of the caller's own records into compact, labelled lines for the assistant prompt.
 *
 * Each builder takes a loose record shape (the JSON the existing use cases return) and returns plain lines. Nothing here reads
 * storage or decides anything; the use cases already applied scope, sealing and ownership. Text is treated like any other
 * untrusted source text (whitespace collapsed, control characters removed, length limited).
 */
const s = (value: unknown, max = 200): string => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const money = (value: unknown): string => (typeof value === "number" && Number.isFinite(value) ? String(value) : s(value, 40));
const isoDay = (value: unknown): string => {
  if (value === undefined || value === null || value === "") return "n/a";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? "n/a" : date.toISOString().slice(0, 10);
};
const startOfToday = (now: Date): number => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
const asArray = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []);
const records = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? (value.filter((v) => typeof v === "object" && v !== null) as Array<Record<string, unknown>>) : []);

/** The "what is awaiting me" inbox: counts per section and the concrete items (flagging anything left from before today). */
export function workInboxLines(inbox: Record<string, unknown> | null | undefined, now: Date): string[] {
  if (!inbox) return [];
  const lines: string[] = [];
  const total = typeof inbox.totalAwaiting === "number" ? inbox.totalAwaiting : 0;
  if (typeof inbox.summary === "string" && inbox.summary.trim() !== "") lines.push(`Summary: ${s(inbox.summary, 400)}`);
  for (const badge of asArray(inbox.badges)) {
    lines.push(`- ${Number(badge.count ?? 0)} awaiting action: ${s(badge.label, 80)} (open ${s(badge.sectionHref, 100)})`);
  }
  const cutoff = startOfToday(now);
  for (const item of asArray(inbox.items).slice(0, 12)) {
    const updated = new Date(String(item.updatedAt ?? ""));
    const leftover = !Number.isNaN(updated.getTime()) && updated.getTime() < cutoff;
    lines.push(`- ${s(item.title, 160)} — open ${s(item.href, 120)}${leftover ? " (left from before today)" : ""}`);
  }
  if (total === 0 && lines.length === 0) lines.push("Nothing is awaiting action right now.");
  return lines;
}

/** Unread notifications, newest first (the user already receives only their own). */
export function notificationLines(list: Record<string, unknown> | null | undefined): string[] {
  if (!list) return [];
  const lines: string[] = [];
  const unread = typeof list.unreadCount === "number" ? list.unreadCount : 0;
  if (unread > 0) lines.push(`${unread} unread notification${unread === 1 ? "" : "s"}.`);
  for (const n of asArray(list.notifications).slice(0, 6)) {
    lines.push(`- ${s(n.title, 160)}${n.read === false ? " (unread)" : ""}, ${isoDay(n.createdAt)}`);
  }
  return lines;
}

/** Awards the caller may see, highlighting pending approvals that may need their decision. */
export function awardLines(awards: Record<string, unknown> | null | undefined): string[] {
  if (!awards) return [];
  return asArray(awards.awards).slice(0, 12).map((a) =>
    `- Award ${s(a.awardId, 60)} for tender ${s(a.tenderId, 60)}: ${s(a.status, 30)}, updated ${isoDay(a.updatedAt)}`,
  );
}

/** Committee assignments with their declaration and evaluation deadline. */
export function assignmentLines(assignments: Record<string, unknown> | null | undefined): string[] {
  if (!assignments) return [];
  return asArray(assignments.assignments).slice(0, 12).map((a) => {
    const tender = (a.tender ?? {}) as Record<string, unknown>;
    const declaration = a.declaration as Record<string, unknown> | null | undefined;
    const decided = declaration ? (declaration.hasConflict === true ? "conflict declared" : "no conflict declared") : "declaration pending";
    return `- Tender "${s(tender.title, 140)}" (${s(tender.status, 20)}), submission deadline ${isoDay(tender.submissionDeadline)}; ${decided}; evaluation deadline ${isoDay(a.evaluationDeadline)}`;
  });
}

/** The evaluation progress of one tender: quorum, each member's completion and whether the report is ready. */
export function evaluationProgressLines(progress: Record<string, unknown> | null | undefined): string[] {
  if (!progress) return [];
  const lines = [
    `Eligible bids: ${Number(progress.eligibleBids ?? 0)}; required counted members: ${Number(progress.requiredMembers ?? 0)}; collective ready: ${progress.collectiveReady === true ? "yes" : "no"}; report submitted: ${progress.reportSubmitted === true ? "yes" : "no"}.`,
  ];
  for (const m of asArray(progress.members).slice(0, 12)) {
    lines.push(`- Member ${s(m.evaluatorId, 60)}: ${s(m.declaration, 40)}, counted ${m.counted === true ? "yes" : "no"}, completed ${Number(m.completed ?? 0)}/${Number(m.totalBids ?? 0)}, deadline ${isoDay(m.evaluationDeadline)}`);
  }
  return lines;
}

/** Milestones past their due date on active contracts the caller may see. */
export function overdueMilestoneLines(milestones: Record<string, unknown> | null | undefined): string[] {
  if (!milestones) return [];
  return asArray(milestones.milestones).slice(0, 12).map((m) =>
    `- "${s(m.milestoneName, 140)}" on contract ${s(m.contractId, 60)}: due ${isoDay(m.dueDate)}, status ${s(m.status, 30)} (OVERDUE)`,
  );
}

/** Advisory delay risk per active contract, highest risk first (already sorted by the use case). */
export function delayRiskLines(risks: Record<string, unknown> | null | undefined): string[] {
  if (!risks) return [];
  return asArray(risks.contracts).slice(0, 10).map((c) => {
    const risk = (c.risk ?? {}) as Record<string, unknown>;
    const reasonText = records(risk.reasons).slice(0, 2).map((r) => s(r.text, 160)).filter(Boolean).join("; ");
    return `- ${s(c.contractReference, 40)} "${s(c.contractTitle, 120)}" ends ${isoDay(c.endDate)}: risk ${s(risk.level, 30)}${reasonText ? ` — ${reasonText}` : ""}`;
  });
}

/** Price indicators for one tender (facts, indicators and estimates from the system). */
export function priceInsightLines(price: Record<string, unknown> | null | undefined): string[] {
  if (!price) return [];
  const analysis = (price.analysis ?? {}) as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof analysis.medianBid === "number") lines.push(`Median eligible offer: ${money(analysis.medianBid)}.`);
  const benchmark = analysis.benchmark as Record<string, unknown> | null | undefined;
  if (benchmark) lines.push(`Historical benchmark for this category: ${Math.round(Number(benchmark.medianRatio ?? 0) * 100)}% of budget (median of ${Number(benchmark.sampleSize ?? 0)} earlier awards).`);
  for (const insight of records(analysis.insights)) {
    lines.push(`- [${s(insight.basis, 20)}] ${s(insight.title, 120)}: ${s(insight.explanation, 300)}`);
  }
  return lines;
}

/** Join builder output into one source text, or null when there is nothing to say. */
export function joinLines(lines: readonly string[]): string | null {
  const text = lines.filter((line) => line.trim() !== "").join("\n");
  return text.trim() === "" ? null : sanitizeSourceText(text);
}
