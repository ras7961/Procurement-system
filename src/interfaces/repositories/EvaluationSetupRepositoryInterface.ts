import type { EvaluationSetup } from "@/entities/EvaluationSetup";

/** interfaces.EvaluationSetupRepositoryInterface (NOT in the ODD): one methodology record per tender; save() creates or replaces it. */
export interface EvaluationSetupRepositoryInterface {
  findByTenderId(tenderId: string): Promise<EvaluationSetup | null>;
  save(setup: EvaluationSetup): Promise<EvaluationSetup>;
}
