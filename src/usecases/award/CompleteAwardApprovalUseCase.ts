import { AwardNotFoundException } from "@/entities/exceptions";
import type { AwardDecisionRepositoryInterface, AwardReconciliation } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";

/**
 * INTERNAL recovery (no HTTP route, no user input beyond an award id): rolls an interrupted award decision forward to completion
 * (award update, then, for an approval, the tender). It decides nothing: the repository only acts on an EXISTING decision record, only
 * moves a tender that is still Closed, and never awards a tender without an Approved award that has an Approved decision. Idempotent
 * and safe to run concurrently. `executeAll` is the sweep for a scheduler or an operator.
 */
export class CompleteAwardApprovalUseCase {
  constructor(private readonly decisions: AwardDecisionRepositoryInterface) {}
  async execute(awardId: string): Promise<AwardReconciliation> {
    if (typeof awardId !== "string" || !/^\S{1,100}$/.test(awardId)) throw new AwardNotFoundException();
    return this.decisions.reconcile(awardId);
  }
  executeAll(limit?: number): Promise<AwardReconciliation[]> {
    return this.decisions.reconcileAll(limit);
  }
}
