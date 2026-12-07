import { DEFAULT_ANALYSIS_PAGE_SIZE, MAX_ANALYSIS_PAGE_SIZE, type AIAnalysis, type AnalysisStatus, type FollowUp } from "@/entities/AIAnalysis";

export interface AIAnalysisQuery {
  limit?: number;
  skip?: number;
}

export function normalizeAnalysisQuery(query: AIAnalysisQuery = {}): { limit: number; skip: number } {
  const limit = Math.min(Math.max(Math.trunc(query.limit ?? DEFAULT_ANALYSIS_PAGE_SIZE), 1), MAX_ANALYSIS_PAGE_SIZE);
  const skip = Math.max(Math.trunc(query.skip ?? 0), 0);
  return { limit, skip };
}

/**
 * ODD: interfaces.AIAnalysisRepositoryInterface (create, findById, findByRelatedEntity -> findByTenderId, updateResult/updateStatus -> update).
 * `update` replaces the stored analysis only if it is still in `expectedStatus` (Processing), so a finished analysis is never overwritten.
 * Throws AIAnalysisNotFoundException when the analysis is gone, AIAnalysisRepositoryException when it was changed by another request.
 */
export interface AIAnalysisRepositoryInterface {
  create(analysis: AIAnalysis): Promise<AIAnalysis>;
  findById(analysisId: string): Promise<AIAnalysis | null>;
  /** Newest first. */
  findByTenderId(tenderId: string, query?: AIAnalysisQuery): Promise<AIAnalysis[]>;
  update(analysis: AIAnalysis, condition: { expectedStatus: AnalysisStatus }): Promise<AIAnalysis>;
  /**
   * Stage 12. ATOMICALLY adds one follow-up to a Completed analysis that has fewer than `max` of them, and returns the stored analysis.
   * Two requests at once can never exceed `max` or overwrite each other. Throws AIAnalysisNotFoundException when the analysis is gone,
   * AIAnalysisRepositoryException when it is not Completed or already holds `max` follow-ups.
   */
  appendFollowUp(analysisId: string, followUp: FollowUp, max: number): Promise<AIAnalysis>;
}
