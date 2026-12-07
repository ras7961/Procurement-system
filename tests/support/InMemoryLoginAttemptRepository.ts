import type { LoginAttemptPolicy, LoginAttemptRepositoryInterface } from "@/interfaces/repositories/LoginAttemptRepositoryInterface";

/** In-memory stand-in (NOT MongoDB) with the same window/lockout semantics as MongoLoginAttemptRepository. */
export class InMemoryLoginAttemptRepository implements LoginAttemptRepositoryInterface {
  readonly rows = new Map<string, { failures: number; windowStart: Date; lockedUntil: Date | null }>();
  private key = (id: string) => id.trim().toLowerCase();
  async getLockedUntil(id: string, now: Date) { const r = this.rows.get(this.key(id)); return r?.lockedUntil && r.lockedUntil > now ? r.lockedUntil : null; }
  async recordFailure(id: string, now: Date, p: LoginAttemptPolicy) {
    const r = this.rows.get(this.key(id));
    const stale = !r || r.windowStart.getTime() <= now.getTime() - p.windowMs;
    const failures = stale ? 1 : r.failures + 1;
    const lockedUntil = failures >= p.maxFailures ? new Date(now.getTime() + p.lockMs) : (r?.lockedUntil ?? null);
    this.rows.set(this.key(id), { failures, windowStart: stale ? now : r.windowStart, lockedUntil });
    return lockedUntil && lockedUntil > now ? lockedUntil : null;
  }
  async reset(id: string) { this.rows.delete(this.key(id)); }
}
