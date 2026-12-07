import { EvaluationSetup } from "@/entities/EvaluationSetup";
import type { EvaluationSetupRepositoryInterface } from "@/interfaces/repositories/EvaluationSetupRepositoryInterface";

const copy = (s: EvaluationSetup) => EvaluationSetup.restore({ ...s.toJSON(), updatedAt: s.updatedAt });

export class InMemoryEvaluationSetupRepository implements EvaluationSetupRepositoryInterface {
  private readonly rows = new Map<string, EvaluationSetup>();
  async findByTenderId(tenderId: string) {
    const row = this.rows.get(tenderId);
    return row ? copy(row) : null;
  }
  async save(setup: EvaluationSetup) {
    this.rows.set(setup.tenderId, copy(setup));
    return copy(setup);
  }
}
