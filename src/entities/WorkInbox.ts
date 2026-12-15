/**
 * The signed-in user's work inbox: what is AWAITING THEIR ACTION (not merely "recent"), plus a short deterministic summary.
 *
 * The rule is per role and is documented on the repository that computes it. The inbox never decides anything and never changes a record; it
 * only points at work the user is entitled to see (the same authorization as the linked pages). Counts are current outstanding work, so a badge
 * stays until the work is actually done; the browser separately tracks, per section, when the user last looked, to mark which items are NEW.
 */

export const MAX_WORK_ITEMS = 20;

/** One navigation section with work awaiting the user. `sectionHref` is the navigation link (for example /tenders). */
export interface WorkBadge {
  sectionHref: string;
  label: string;
  count: number;
}

/** One concrete item the user can open. `href` points at the record; `sectionHref` at its section (used for the "seen" marker). */
export interface WorkItem {
  sectionHref: string;
  href: string;
  title: string;
  updatedAt: string;
}

export interface WorkInbox {
  badges: WorkBadge[];
  items: WorkItem[];
  totalAwaiting: number;
  /** A plain, deterministic sentence built from the badges (no model involved, so it can never invent work). */
  summary: string;
  refreshedAt: string;
}

/** What the repository returns before the use case adds labels, ordering and the summary. */
export interface WorkItemRow {
  sectionHref: string;
  href: string;
  title: string;
  updatedAt: Date;
}
export interface WorkInboxSnapshot {
  counts: Record<string, number>;
  items: WorkItemRow[];
}

const SECTION_LABELS: Readonly<Record<string, string>> = {
  "/requests": "Requests",
  "/tenders": "Tenders",
  "/suppliers": "Suppliers awaiting verification",
  "/suppliers/me": "My profile",
  "/awards": "Awards",
  "/users": "Users awaiting approval",
  "/contracts": "Contracts",
  "/committee": "Assignments",
  "/insights/delay-risk": "Delay risk",
};

export function workSectionLabel(sectionHref: string): string {
  return SECTION_LABELS[sectionHref] ?? sectionHref;
}
