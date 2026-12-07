import type { EvaluationReport } from "@/entities/EvaluationReport";

/**
 * interfaces.EvaluationReportRepositoryInterface (NOT in the ODD). One report per tender, never changed or deleted.
 * create() throws EvaluationPreconditionException when the tender already has a report OF THAT VERSION, even under concurrent requests
 * (and when another report already supersedes the same predecessor): at most one report per tender and version.
 *
 * Stage 6F: a tender may have several versions (the original and its replacements). `findByTenderId` returns the CURRENT one (the highest
 * version), so every consumer that asks for "the tender's report" gets the applicable one and an award built on an older version no
 * longer matches. `findAllByTenderId` returns the history, oldest first; `findByTenderIdAndVersion` one specific version.
 */
export interface EvaluationReportRepositoryInterface {
  create(report: EvaluationReport): Promise<EvaluationReport>;
  findByTenderId(tenderId: string): Promise<EvaluationReport | null>;
  findAllByTenderId(tenderId: string): Promise<EvaluationReport[]>;
  findByTenderIdAndVersion(tenderId: string, version: number): Promise<EvaluationReport | null>;
}
