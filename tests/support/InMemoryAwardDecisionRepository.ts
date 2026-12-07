import { AwardApprovalIncompleteException, AwardModifiedException, AwardNotFoundException, DuplicateAwardDecisionException } from "@/entities/exceptions";
import { Award } from "@/entities/Award";
import type { AwardDecision } from "@/entities/AwardDecision";
import type { AwardDecisionOutcome, AwardDecisionRepositoryInterface, AwardReconciliation } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { InMemoryAwardRepository } from "./InMemoryAwardRepository";

/**
 * In-memory double that follows the same DECISION-FIRST contract as MongoAwardDecisionRepository's standalone path, with failure
 * injection. It proves use-case and API behaviour only; the repository's own code is exercised against fake collections and, where a
 * MongoDB is available, a real one.
 */
export class InMemoryAwardDecisionRepository implements AwardDecisionRepositoryInterface {
  private readonly rows: AwardDecision[] = [];
  /** Make the next record() fail at this step (after the decision is stored), to test recovery. `decisionInsert` fails before anything is stored. */
  failAt: "decisionInsert" | "awardUpdate" | "tenderUpdate" | null = null;
  /** Runs at the start of record(), before its first write: used to model a concurrent decision. */
  beforeWrite: (() => Promise<void> | void) | null = null;

  constructor(private readonly awards: InMemoryAwardRepository, private readonly tenders: TenderRepositoryInterface) {}

  async record(input: { award: Award; expectedVersion: number; decision: AwardDecision; awardTender: boolean }): Promise<AwardDecisionOutcome> {
    const hook = this.beforeWrite;
    this.beforeWrite = null;
    await hook?.();
    const current = await this.awards.findById(input.award.awardId);
    if (!current) throw new AwardNotFoundException();
    if (current.status !== "PendingApproval" || current.version !== input.expectedVersion) throw new AwardModifiedException();
    if (this.failAt === "decisionInsert") throw new Error("injected decision insert failure");
    if (this.rows.some((d) => d.awardId === input.decision.awardId)) {
      await this.reconcile(input.decision.awardId).catch(() => undefined);
      throw new DuplicateAwardDecisionException();
    }
    this.rows.push(input.decision);
    try {
      if (this.failAt === "awardUpdate") throw new Error("injected award update failure");
      this.applyAward(input.decision);
      if (input.awardTender) {
        if (this.failAt === "tenderUpdate") throw new Error("injected tender update failure");
        await this.applyTender(input.decision.tenderId);
      }
    } catch (error) {
      throw new AwardApprovalIncompleteException({ cause: error });
    }
    return { award: input.award, decision: input.decision, tenderAwarded: input.awardTender, atomic: false };
  }

  private applyAward(d: AwardDecision): "applied" | "already" | "conflict" {
    const row = this.awards.peek(d.awardId);
    if (!row) throw new AwardNotFoundException();
    if (row.status === "PendingApproval" && row.version === d.awardVersionBefore) {
      this.awards.forceRestore(Award.restore({ ...row.toProps(), status: d.decision, updatedAt: d.decidedAt, version: d.awardVersionAfter }));
      return "applied";
    }
    return row.status === d.decision && row.version === d.awardVersionAfter ? "already" : "conflict";
  }
  private async applyTender(tenderId: string): Promise<boolean> {
    const tender = await this.tenders.findById(tenderId);
    if (!tender || tender.status !== "Closed") return false;
    await this.tenders.updateStatus(tenderId, "Awarded");
    return true;
  }

  async reconcile(awardId: string): Promise<AwardReconciliation> {
    const award = await this.awards.findById(awardId);
    if (!award) throw new AwardNotFoundException();
    const d = this.rows.find((x) => x.awardId === awardId);
    if (!d) return award.status === "PendingApproval" ? { awardId, repaired: [], consistent: true } : { awardId, repaired: [], consistent: false, issue: "the award is decided but has no decision record" };
    const repaired: Array<"award" | "tender"> = [];
    const applied = this.applyAward(d);
    if (applied === "applied") repaired.push("award");
    if (applied === "conflict") return { awardId, repaired, consistent: false, issue: "the award does not match its recorded decision" };
    if (d.decision === "Approved") {
      if (await this.applyTender(d.tenderId)) repaired.push("tender");
      else if ((await this.tenders.findById(d.tenderId))?.status !== "Awarded") return { awardId, repaired, consistent: false, issue: "the award is approved but the tender is no longer Closed" };
    }
    return { awardId, repaired, consistent: true };
  }
  async findReconciliationCandidates(limit = 200): Promise<string[]> {
    const ids: string[] = [];
    for (const id of this.awards.ids()) {
      const award = this.awards.peek(id)!;
      const hasDecision = this.rows.some((d) => d.awardId === id);
      const incomplete = (award.status === "PendingApproval" && hasDecision) || (award.status === "Approved" && (await this.tenders.findById(award.tenderId))?.status === "Closed");
      if (incomplete && ids.length < limit) ids.push(id);
    }
    return ids;
  }
  async reconcileAll(limit = 200): Promise<AwardReconciliation[]> {
    const out: AwardReconciliation[] = [];
    for (const id of await this.findReconciliationCandidates(limit)) {
      try {
        const r = await this.reconcile(id);
        if (r.repaired.length > 0 || !r.consistent) out.push(r);
      } catch {
        out.push({ awardId: id, repaired: [], consistent: false, issue: "the award could not be reconciled; it will be retried" });
      }
    }
    return out;
  }
  async findByAwardId(awardId: string) { return this.rows.filter((d) => d.awardId === awardId); }
  async findByTenderId(tenderId: string) { return this.rows.filter((d) => d.tenderId === tenderId); }
}
