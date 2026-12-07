import { AIAnalysis, type AnalysisStatus, type FollowUp } from "@/entities/AIAnalysis";
import { AIAnalysisNotFoundException, AIAnalysisRepositoryException } from "@/entities/exceptions";
import { normalizeAnalysisQuery, type AIAnalysisQuery, type AIAnalysisRepositoryInterface } from "@/interfaces/repositories/AIAnalysisRepositoryInterface";

const copy = (a: AIAnalysis) => AIAnalysis.restore(a.toProps());

export class InMemoryAIAnalysisRepository implements AIAnalysisRepositoryInterface {
  private readonly rows = new Map<string, AIAnalysis>();
  async create(analysis: AIAnalysis) {
    if (this.rows.has(analysis.analysisId)) throw new AIAnalysisRepositoryException({ details: { reason: "duplicate analysisId" } });
    this.rows.set(analysis.analysisId, copy(analysis));
    return copy(analysis);
  }
  async findById(analysisId: string) {
    const row = this.rows.get(analysisId);
    return row ? copy(row) : null;
  }
  async findByTenderId(tenderId: string, query?: AIAnalysisQuery) {
    const { limit, skip } = normalizeAnalysisQuery(query);
    return [...this.rows.values()]
      .filter((a) => a.tenderId === tenderId)
      .sort((a, b) => b.analysisDate.getTime() - a.analysisDate.getTime() || a.analysisId.localeCompare(b.analysisId))
      .slice(skip, skip + limit)
      .map(copy);
  }
  async update(analysis: AIAnalysis, condition: { expectedStatus: AnalysisStatus }) {
    const stored = this.rows.get(analysis.analysisId);
    if (!stored) throw new AIAnalysisNotFoundException();
    if (stored.status !== condition.expectedStatus) throw new AIAnalysisRepositoryException({ details: { reason: "the analysis was changed by another request" } });
    this.rows.set(analysis.analysisId, copy(analysis));
    return copy(analysis);
  }
  async appendFollowUp(analysisId: string, followUp: FollowUp, max: number) {
    const stored = this.rows.get(analysisId);
    if (!stored) throw new AIAnalysisNotFoundException();
    if (stored.status !== "Completed" || stored.followUpCount >= max) throw new AIAnalysisRepositoryException({ details: { reason: "the analysis cannot take another follow-up" } });
    const props = stored.toProps();
    const next = AIAnalysis.restore({ ...props, followUps: [...props.followUps, followUp] });
    this.rows.set(analysisId, next);
    return copy(next);
  }
}
