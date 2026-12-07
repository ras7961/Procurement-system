import type { AIAnalysisOutput, AIAnalysisRequest, AIFollowUpRequest, AIOperation, AIServiceInterface } from "@/interfaces/services/AIServiceInterface";

/** A controllable AIServiceInterface for tests: records every call, and answers with a valid, source-backed output unless told otherwise. No model, no network. */
export class FakeAIService implements AIServiceInterface {
  readonly calls: Array<{ operation: AIOperation; request: AIAnalysisRequest | AIFollowUpRequest }> = [];
  handler: (operation: AIOperation, request: AIAnalysisRequest & Partial<AIFollowUpRequest>) => Promise<AIAnalysisOutput> | AIAnalysisOutput = (_operation, request) => defaultOutput(request);

  analyzeDocument(request: AIAnalysisRequest) { return this.#call("analyzeDocument", request); }
  compareBids(request: AIAnalysisRequest) { return this.#call("compareBids", request); }
  checkCompliance(request: AIAnalysisRequest) { return this.#call("checkCompliance", request); }
  assessRisk(request: AIAnalysisRequest) { return this.#call("assessRisk", request); }
  answerFollowUp(request: AIFollowUpRequest) { return this.#call("answerFollowUp", request); }

  async #call(operation: AIOperation, request: AIAnalysisRequest | AIFollowUpRequest) {
    this.calls.push({ operation, request });
    return this.handler(operation, request);
  }
  reset() {
    this.calls.length = 0;
    this.handler = (_operation, request) => defaultOutput(request);
  }
}

export function defaultOutput(request: AIAnalysisRequest): AIAnalysisOutput {
  const first = request.sources.find((s) => s.ref.endsWith(".technicalProposal")) ?? request.sources[0]!;
  return {
    summary: "The bid proposes the requested supply.",
    observations: [{ category: "Technical", statement: "The proposal describes the delivery scope.", severity: "Info", sources: [{ ref: first.ref, quote: first.text.slice(0, 20) }] }],
    recommendation: "Reviewers should confirm the delivery timeline with the supplier.",
    riskLevel: "Low",
    confidence: 0.7,
    modelName: "fake-model",
  };
}
