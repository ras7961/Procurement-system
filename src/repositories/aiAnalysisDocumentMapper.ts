import { AIAnalysis, type AIAnalysisProps } from "@/entities/AIAnalysis";
import { AIAnalysisRepositoryException } from "@/entities/exceptions";
import { toDomainDate } from "./userDocumentMapper";

export interface AIAnalysisDocument extends Omit<AIAnalysisProps, "analysisId"> {
  _id: string;
}

export function toAIAnalysisDocument(analysis: AIAnalysis): AIAnalysisDocument {
  const { analysisId, ...rest } = analysis.toProps();
  return { _id: analysisId, ...rest };
}

export function toAIAnalysis(document: AIAnalysisDocument): AIAnalysis {
  try {
    const { _id, analysisDate, ...rest } = document;
    return AIAnalysis.restore({ ...rest, analysisId: String(_id), analysisDate: toDomainDate(analysisDate), followUps: (rest.followUps ?? []).map((f) => ({ ...f, askedAt: toDomainDate(f.askedAt) })) });
  } catch (error) {
    throw new AIAnalysisRepositoryException({ cause: error, details: { reason: "stored AI analysis is invalid" } });
  }
}
