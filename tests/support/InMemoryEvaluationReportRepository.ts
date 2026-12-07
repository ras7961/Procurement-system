import { EvaluationReport } from "@/entities/EvaluationReport";
import { EvaluationPreconditionException } from "@/entities/exceptions";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";

const copy = (r: EvaluationReport) => {
  const j = r.toJSON();
  return EvaluationReport.restore({ ...j, submittedAt: new Date(j.submittedAt) });
};

/** In-memory double with the same guarantees as the Mongo repository: one report per (tender, version), one replacement per report. */
export class InMemoryEvaluationReportRepository implements EvaluationReportRepositoryInterface {
  private readonly rows: EvaluationReport[] = [];
  async create(report: EvaluationReport) {
    // No await between the checks and the write: like a unique index, the claim is atomic.
    if (this.rows.some((r) => r.tenderId === report.tenderId && r.version === report.version)) throw new EvaluationPreconditionException("a report has already been submitted for this tender");
    if (report.supersedesReportId !== null && this.rows.some((r) => r.supersedesReportId === report.supersedesReportId)) throw new EvaluationPreconditionException("this report has already been superseded");
    this.rows.push(copy(report));
    return copy(report);
  }
  async findAllByTenderId(tenderId: string) {
    return this.rows.filter((r) => r.tenderId === tenderId).sort((a, b) => a.version - b.version).map(copy);
  }
  async findByTenderId(tenderId: string) {
    const all = await this.findAllByTenderId(tenderId);
    return all.length === 0 ? null : all[all.length - 1]!;
  }
  async findByTenderIdAndVersion(tenderId: string, version: number) {
    const row = this.rows.find((r) => r.tenderId === tenderId && r.version === version);
    return row ? copy(row) : null;
  }
}
