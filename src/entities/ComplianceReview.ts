import { InvalidProcurementRequestException } from "./exceptions";

/**
 * Stage 18: a person's judgement on ONE row of the compliance matrix (a tender requirement or evaluation criterion, for one bid).
 * It is a review note only. It never changes a score, a bid's compliance status or an evaluation.
 */
export const COMPLIANCE_DECISIONS = ["Confirmed met", "Partially met", "Not met", "Needs clarification"] as const;
export type ComplianceDecision = (typeof COMPLIANCE_DECISIONS)[number];
export const ROW_KINDS = ["requirement", "criterion"] as const;
export type RowKind = (typeof ROW_KINDS)[number];

export interface ComplianceReview { bidId: string; tenderId: string; kind: RowKind; index: number; text: string; decision: ComplianceDecision; note: string | null; reviewedBy: string; reviewedAt: Date }

export function newComplianceReview(input: { bidId: string; tenderId: string; kind: unknown; index: unknown; text: string; decision: unknown; note: unknown; reviewedBy: string; now: Date }): ComplianceReview {
  const issues: string[] = [];
  if (!(ROW_KINDS as readonly unknown[]).includes(input.kind)) issues.push(`kind must be one of: ${ROW_KINDS.join(", ")}`);
  if (typeof input.index !== "number" || !Number.isInteger(input.index) || input.index < 0 || input.index > 1000) issues.push("index must be a whole number");
  if (!(COMPLIANCE_DECISIONS as readonly unknown[]).includes(input.decision)) issues.push(`decision must be one of: ${COMPLIANCE_DECISIONS.join(", ")}`);
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null && input.note !== "") {
    if (typeof input.note !== "string" || input.note.trim().length > 1000) issues.push("note must be text of at most 1000 characters"); else note = input.note.trim();
  }
  if (issues.length > 0) throw new InvalidProcurementRequestException(issues);
  return { bidId: input.bidId, tenderId: input.tenderId, kind: input.kind as RowKind, index: input.index as number, text: input.text, decision: input.decision as ComplianceDecision, note, reviewedBy: input.reviewedBy, reviewedAt: input.now };
}
