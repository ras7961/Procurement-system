/**
 * Stage 18 — contract delay risk. PURE: milestone facts and supplier history in, risk indicators out.
 * It reports WHY a contract looks at risk, from dates and records. It does not predict a probability and it refuses to guess when
 * there is nothing to go on ("Insufficient data").
 */
export type RiskLevel = "Low" | "Medium" | "High";
export type AssessedLevel = RiskLevel | "Insufficient data";
export interface MilestoneFact { milestoneId: string; name: string; dueDate: Date; originalDueDate: Date; status: string; completionDate: Date | null }
export interface SupplierHistory { completedMilestones: number; lateMilestones: number; deliveryScores: number[] }
export interface RiskReason { level: RiskLevel | "Info"; text: string; milestoneId?: string }
export interface MilestoneRisk { milestoneId: string; name: string; dueDate: string; status: string; level: RiskLevel | null; reasons: string[] }
export interface ContractRisk { level: AssessedLevel; reasons: RiskReason[]; milestones: MilestoneRisk[] }

export const DAY = 86_400_000;
export const SOON_DAYS = 7;
export const END_SOON_DAYS = 14;
export const EXTENDED_MEDIUM_DAYS = 14;
export const MIN_HISTORY_MILESTONES = 3;
export const MIN_HISTORY_SCORES = 2;
export const LATE_RATE_LIMIT = 0.4;
export const LOW_DELIVERY_SCORE = 60;
const ORDER: Record<string, number> = { Info: 0, Low: 1, Medium: 2, High: 3 };
const days = (ms: number) => Math.ceil(ms / DAY);

export function assessContractRisk(input: { endDate: Date; milestones: MilestoneFact[]; history: SupplierHistory; now: Date }): ContractRisk {
  const { now, history } = input;
  const reasons: RiskReason[] = [];
  const perMilestone: MilestoneRisk[] = [];
  const open = input.milestones.filter((m) => m.status !== "Completed");

  for (const m of input.milestones) {
    const r: RiskReason[] = [];
    if (m.status !== "Completed") {
      const untilDue = m.dueDate.getTime() - now.getTime();
      if (untilDue < 0) r.push({ level: "High", text: `"${m.name}" is ${days(-untilDue)} day(s) overdue.`, milestoneId: m.milestoneId });
      else if (m.status === "Pending" && untilDue <= SOON_DAYS * DAY) r.push({ level: "Medium", text: `"${m.name}" is due in ${days(untilDue)} day(s) and work has not started.`, milestoneId: m.milestoneId });
      if (m.status === "Rejected") r.push({ level: "Medium", text: `The deliverable for "${m.name}" was rejected and must be resubmitted.`, milestoneId: m.milestoneId });
      const moved = m.dueDate.getTime() - m.originalDueDate.getTime();
      if (moved > 0) r.push({ level: moved >= EXTENDED_MEDIUM_DAYS * DAY ? "Medium" : "Low", text: `The due date of "${m.name}" was moved ${days(moved)} day(s) later than first agreed.`, milestoneId: m.milestoneId });
    }
    const top = r.reduce<RiskLevel | null>((acc, x) => (x.level !== "Info" && (acc === null || ORDER[x.level]! > ORDER[acc]!) ? x.level : acc), null);
    perMilestone.push({ milestoneId: m.milestoneId, name: m.name, dueDate: m.dueDate.toISOString(), status: m.status, level: top, reasons: r.map((x) => x.text) });
    reasons.push(...r);
  }

  const untilEnd = input.endDate.getTime() - now.getTime();
  if (open.length > 0 && untilEnd < 0) reasons.push({ level: "High", text: `The contract end date passed ${days(-untilEnd)} day(s) ago and ${open.length} milestone(s) are not completed.` });
  else if (open.length > 0 && untilEnd <= END_SOON_DAYS * DAY) reasons.push({ level: "Medium", text: `The contract ends in ${days(untilEnd)} day(s) with ${open.length} milestone(s) not completed.` });

  if (history.completedMilestones >= MIN_HISTORY_MILESTONES) {
    const rate = history.lateMilestones / history.completedMilestones;
    if (rate >= LATE_RATE_LIMIT) reasons.push({ level: "Medium", text: `This supplier completed ${history.lateMilestones} of ${history.completedMilestones} earlier milestones after their due date.` });
  } else reasons.push({ level: "Info", text: `Supplier history is limited (${history.completedMilestones} completed milestone(s) on record), so it is not used.` });
  if (history.deliveryScores.length >= MIN_HISTORY_SCORES) {
    const avg = history.deliveryScores.reduce((a, b) => a + b, 0) / history.deliveryScores.length;
    if (avg < LOW_DELIVERY_SCORE) reasons.push({ level: "Medium", text: `The supplier's average delivery score on earlier contracts is ${Math.round(avg)} out of 100 (${history.deliveryScores.length} reviews).` });
  }

  const real = reasons.filter((x) => x.level !== "Info");
  if (input.milestones.length === 0 && real.length === 0) return { level: "Insufficient data", reasons: [{ level: "Info", text: "No milestones are recorded for this contract, so no delay risk can be assessed." }, ...reasons], milestones: perMilestone };
  const level: RiskLevel = real.reduce<RiskLevel>((acc, x) => (ORDER[x.level]! > ORDER[acc]! ? (x.level as RiskLevel) : acc), "Low");
  if (real.length === 0) reasons.unshift({ level: "Info", text: "No delay indicators were found in the milestone dates and the available history." });
  return { level, reasons, milestones: perMilestone };
}
