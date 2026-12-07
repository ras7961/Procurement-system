import { COMPLIANCE_DECISIONS, newComplianceReview, type ComplianceReview, type RowKind } from "@/entities/ComplianceReview";
import { BidNotFoundException, UnauthorizedAccessException } from "@/entities/exceptions";
import type { ComplianceReviewRepositoryInterface } from "@/interfaces/repositories/ComplianceReviewRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { BidDto } from "@/usecases/bid/dtos";
import { findEvidence, type EvidenceIndicator } from "./complianceMatching";

export interface MatrixRow { kind: RowKind; index: number; text: string; indicator: EvidenceIndicator; review: ComplianceReview | null }
export interface MatrixFile { name: string; text: string | null }
export interface ComplianceMatrixDto {
  tender: { tenderId: string; title: string; status: string };
  bid: { bidId: string; status: string };
  rows: MatrixRow[];
  /** Files that were read, and files that could not be (images, scans): a person must read those. */
  filesRead: string[];
  filesNotRead: string[];
  /** The latest completed AI "Compliance Check" for this bid, if one was requested. Advisory only. */
  aiObservations: { analysisId: string; analysisDate: string; summary: string | null; observations: Array<{ statement: string; severity?: string }> } | null;
  notice: string;
}
export const MATRIX_NOTICE = "Evidence is found by matching the requirement's key words in the bid text and readable files. It is an indicator, not proof, and it is not a score. Only the reviewer's decision counts, and it never changes an evaluation score.";

type AnalysisLike = { analysisType: string; bidId: string | null; status: string; analysisId: string; analysisDate: Date | string; summary: string | null; findings: Array<{ statement?: string; description?: string; severity?: string }> };

/**
 * Stage 18 — compliance matrix: the tender's REAL requirements and evaluation criteria against one bid's proposal and attached files.
 * Access is inherited: the bid is read through BidSubmissionUseCase.getBid as the caller (Administrator, the tender's Broker, a counted
 * committee member; sealed until the tender closes), so nothing is exposed that the caller could not already open.
 * Reviews (Confirmed met / Partially met / Not met / Needs clarification) can be recorded by counted committee members only.
 * Nothing here invents a requirement or a score, and nothing is written to evaluation data.
 */
export class ComplianceMatrixUseCase {
  constructor(
    private readonly authorization: AuthorizeUseCase,
    private readonly getBid: (input: { actingUserId: string; bidId: string }) => Promise<BidDto>,
    private readonly tenders: TenderRepositoryInterface,
    private readonly reviews: ComplianceReviewRepositoryInterface,
    private readonly readFiles: (bidId: string) => Promise<MatrixFile[]>,
    private readonly getTenderAnalyses: (input: { actingUserId: string; tenderId: string }) => Promise<{ analyses: unknown[] }>,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async getMatrix(input: { actingUserId: string; bidId: string }): Promise<ComplianceMatrixDto> {
    const { bid, tender } = await this.open(input.actingUserId, input.bidId);
    const files = await this.readFiles(bid.bidId);
    const sources = [{ name: "Technical proposal", text: bid.technicalProposal }, ...files.filter((f) => f.text !== null).map((f) => ({ name: f.name, text: f.text as string }))];
    const stored = new Map((await this.reviews.findByBid(bid.bidId)).map((r) => [`${r.kind}|${r.index}`, r]));
    const row = (kind: RowKind, text: string, index: number): MatrixRow => ({ kind, index, text, indicator: findEvidence(text, sources), review: stored.get(`${kind}|${index}`) ?? null });
    return {
      tender: { tenderId: tender.tenderId, title: tender.title, status: tender.status },
      bid: { bidId: bid.bidId, status: bid.status },
      rows: [...tender.requirements.map((t, i) => row("requirement", t, i)), ...tender.evaluationCriteria.map((t, i) => row("criterion", t, i))],
      filesRead: files.filter((f) => f.text !== null).map((f) => f.name),
      filesNotRead: files.filter((f) => f.text === null).map((f) => f.name),
      aiObservations: await this.latestAi(input.actingUserId, tender.tenderId, bid.bidId),
      notice: MATRIX_NOTICE,
    };
  }

  /** A counted committee member records their judgement on one row. Replaces their earlier review of that row. */
  async reviewRow(input: { actingUserId: string; bidId: string; kind: unknown; index: unknown; decision: unknown; note?: unknown }): Promise<ComplianceReview> {
    const { caller, bid, tender } = await this.open(input.actingUserId, input.bidId);
    if (caller.roleName !== "Evaluation Committee") throw new UnauthorizedAccessException();
    const list = input.kind === "criterion" ? tender.evaluationCriteria : tender.requirements;
    const text = typeof input.index === "number" ? list[input.index] : undefined;
    if (text === undefined || (input.kind !== "requirement" && input.kind !== "criterion")) throw new BidNotFoundException(); // a row that does not exist cannot be reviewed
    return this.reviews.upsert(newComplianceReview({ bidId: bid.bidId, tenderId: tender.tenderId, kind: input.kind, index: input.index as number, text, decision: input.decision, note: input.note, reviewedBy: caller.userId, now: this.clock() }));
  }

  private async open(actingUserId: string, bidId: string) {
    const granted = await this.authorization.execute({ userId: actingUserId, permission: "bid:read" });
    const bid = await this.getBid({ actingUserId, bidId }); // scope + sealing enforced here
    const tender = await this.tenders.findById(bid.tenderId);
    if (tender === null) throw new BidNotFoundException();
    return { caller: granted.user, bid, tender };
  }

  private async latestAi(actingUserId: string, tenderId: string, bidId: string): Promise<ComplianceMatrixDto["aiObservations"]> {
    try {
      const { analyses } = await this.getTenderAnalyses({ actingUserId, tenderId });
      const found = (analyses as AnalysisLike[]).filter((a) => a.analysisType === "Compliance Check" && a.bidId === bidId && a.status === "Completed")
        .sort((a, b) => new Date(b.analysisDate).getTime() - new Date(a.analysisDate).getTime())[0];
      if (!found) return null;
      return { analysisId: found.analysisId, analysisDate: new Date(found.analysisDate).toISOString(), summary: found.summary, observations: found.findings.map((f) => ({ statement: (f.statement ?? f.description ?? "").slice(0, 500), severity: f.severity })).filter((o) => o.statement !== "") };
    } catch {
      return null; // the AI side is optional; the matrix must work without it
    }
  }
}
export { COMPLIANCE_DECISIONS };
