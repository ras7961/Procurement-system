import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import type { ReevaluationRepositoryInterface } from "@/interfaces/repositories/ReevaluationRepositoryInterface";

/**
 * Crash-window recovery for reevaluations (Stage 6F). A replacement report is stored BEFORE its reevaluation is marked Completed, so a
 * failure in between leaves the reevaluation Open although its report exists. This finishes that one step, and only that one: when the
 * tender's Open reevaluation already has its replacement report (same round, superseding the same predecessor, naming this reevaluation),
 * it is marked Completed with that report. It creates and deletes nothing, rewrites no report, award or decision, and is safe to repeat
 * and to run concurrently (the completion is conditional). It is called at the start of the evaluation and reevaluation write paths; it
 * is NOT a scheduled job (that is Stage 6G). Returns true when it completed one.
 */
export async function completeReevaluationIfReportExists(reevaluations: ReevaluationRepositoryInterface, reports: EvaluationReportRepositoryInterface, tenderId: string, now: Date): Promise<boolean> {
  const open = await reevaluations.findOpenByTenderId(tenderId);
  if (open === null) return false;
  const report = await reports.findByTenderIdAndVersion(tenderId, open.round);
  if (report === null || report.supersedesReportId !== open.previousReportId || report.reevaluationId !== open.reevaluationId) return false;
  open.complete(report.reportId, now);
  await reevaluations.complete(open);
  return true;
}
