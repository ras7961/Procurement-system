/**
 * Port the evaluation workflow calls after a report is submitted, so a PendingApproval award can be prepared from it (Stage 6C).
 * It is INTERNAL: it carries only the tender id (never a bid, supplier or user chosen by a caller), and it is not reachable from any
 * HTTP route. An implementation must never throw into the caller: a failed preparation must not undo the submitted report.
 */
export interface AwardPreparationTriggerInterface {
  onEvaluationReportSubmitted(tenderId: string): Promise<void>;
}
