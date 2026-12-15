import type { AISource } from "@/interfaces/services/AIServiceInterface";

/**
 * Stage 27 — context selection for the assistant.
 *
 * The assistant now has more context than an analysis: a role playbook plus work inbox, notifications, awards, assignments,
 * evaluation progress, overdue milestones, delay risk and price insights. More context is not always better (and the model has a
 * finite context window), so sections carry a priority and are added in that order up to a character cap. Whole sections are kept
 * or left out; text is never cut mid-section. When anything is left out, a short note says so, so the answer is not silently
 * built on partial context.
 *
 * The adapter still performs the exact token budget (Stage 22) and refuses a request that does not fit.
 */
export interface ContextSection {
  /** Source ref the model may cite, e.g. "WORK.inbox". */
  ref: string;
  /** Lower is more important. */
  priority: number;
  text: string;
}

/** A conservative character cap for assistant sources, leaving room for the playbook, question and reply. */
export const MAX_ASSISTANT_CONTEXT_CHARS = 40_000;

export interface SelectedContext {
  sources: AISource[];
  trimmed: boolean;
}

/** Order sections by priority, include whole sections until the cap, and report whether anything was left out. */
export function selectContext(sections: readonly ContextSection[], maxChars = MAX_ASSISTANT_CONTEXT_CHARS): SelectedContext {
  const usable = sections
    .filter((section) => section.text.trim() !== "")
    .slice()
    .sort((a, b) => a.priority - b.priority || a.ref.localeCompare(b.ref));

  const sources: AISource[] = [];
  let total = 0;
  let trimmed = false;
  for (const section of usable) {
    if (sources.length > 0 && total + section.text.length > maxChars) {
      trimmed = true;
      continue;
    }
    sources.push({ ref: section.ref, text: section.text });
    total += section.text.length;
  }
  if (trimmed) {
    sources.push({ ref: "CONTEXT.trimmed", text: "Some less relevant records were left out to fit the assistant's context. Ask about one tender, request or contract to focus." });
  }
  return { sources, trimmed };
}
