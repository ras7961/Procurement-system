/** Pure helpers for bid screens. A bid's financial amount is only ever shown to the people the API already allows; this module just formats. */
export interface BidDto { bidId: string; tenderId: string; supplierId: string; technicalProposal: string; financialProposal: number; supportingDocuments: string[]; submissionDate: string; status: string; complianceStatus: string }
export interface BidForm { technicalProposal: string; financialProposal: string }
export type BidProblems = Partial<Record<keyof BidForm, string>>;
export const TECHNICAL_MAX = 20000;
export function bidProblems(f: BidForm): BidProblems {
  const p: BidProblems = {};
  if (f.technicalProposal.trim() === "") p.technicalProposal = "Describe your technical proposal.";
  else if (f.technicalProposal.trim().length > TECHNICAL_MAX) p.technicalProposal = `At most ${TECHNICAL_MAX} characters.`;
  const n = Number(f.financialProposal);
  if (f.financialProposal.trim() === "" || !Number.isFinite(n) || n <= 0) p.financialProposal = "Enter an amount greater than zero.";
  return p;
}
export const bidBody = (f: BidForm) => ({ technicalProposal: f.technicalProposal.trim(), financialProposal: Number(f.financialProposal) });
/** A bid can still be changed or withdrawn only while it is Submitted; the API enforces the real rule. */
export const canChangeBid = (status: string) => status === "Submitted";
