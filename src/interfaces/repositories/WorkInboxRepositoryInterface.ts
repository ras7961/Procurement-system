import type { RoleName } from "@/entities/Role";
import type { WorkInboxSnapshot } from "@/entities/WorkInbox";

/**
 * Read-only source of "work awaiting my action". The implementation decides, per stored role, which records count (see MongoWorkInboxRepository).
 * The caller is always identified by the authenticated user id; nothing in a request can name another user or role.
 */
export interface WorkInboxScope {
  userId: string;
  roleName: RoleName;
}

export interface WorkInboxRepositoryInterface {
  /** Counts per section and up to `itemLimit` representative items per section, all "awaiting this user's action" at `now`. Never writes. */
  inbox(scope: WorkInboxScope, now: Date, itemLimit: number): Promise<WorkInboxSnapshot>;
}
