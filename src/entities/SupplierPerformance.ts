import { InvalidPerformanceDataException, InvalidPerformanceStatusException } from "./exceptions";

/**
 * ODD: entities.SupplierPerformance. A HUMAN assessment of how a supplier performed on one contract, recorded by an authorized
 * staff member (`evaluatorId`). It is traceable and explainable: it names the contract and supplier, needs written comments,
 * may list evidence references, and keeps a status history.
 *
 * NO AI PATH: nothing here accepts or derives a score from an AI analysis. AI observations can inform the person, but a score only
 * exists because that person typed it in and completed the record.
 *
 * Scores are 0 to 100 (same scale as bid evaluation; the ODD gives no scale). overallScore is the plain mean of the four scores
 * (ODD calculateOverallScore(); the ODD gives no weights), calculated when the record is completed. A Completed record is final:
 * a correction is a new record, so earlier assessments are never overwritten.
 */
export const PERFORMANCE_STATUSES = ["In Progress", "Completed"] as const;
export type PerformanceStatus = (typeof PERFORMANCE_STATUSES)[number];
export const SCORE_FIELDS = ["deliveryScore", "qualityScore", "complianceScore", "communicationScore"] as const;
export type ScoreField = (typeof SCORE_FIELDS)[number];

export interface PerformanceStatusEntry {
  status: PerformanceStatus;
  at: Date;
  by: string;
}

export interface SupplierPerformanceProps {
  performanceId: string;
  supplierId: string;
  contractId: string;
  evaluatorId: string;
  deliveryScore: number | null;
  qualityScore: number | null;
  complianceScore: number | null;
  communicationScore: number | null;
  overallScore: number | null;
  comments: string;
  evidenceReferences: string[];
  evaluationDate: Date;
  status: PerformanceStatus;
  version: number;
  statusHistory: PerformanceStatusEntry[];
}

export type PerformanceChanges = Partial<Record<ScoreField, number>> & { comments?: string; evidenceReferences?: string[] };

const validScore = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const copy = (p: SupplierPerformanceProps): SupplierPerformanceProps => ({ ...p, evaluationDate: new Date(p.evaluationDate), evidenceReferences: [...p.evidenceReferences], statusHistory: p.statusHistory.map((h) => ({ ...h, at: new Date(h.at) })) });

function check(changes: PerformanceChanges): string[] {
  const issues: string[] = [];
  for (const f of SCORE_FIELDS) if (changes[f] !== undefined && !validScore(changes[f])) issues.push(`${f} must be a number from 0 to 100`);
  if (changes.comments !== undefined && (typeof changes.comments !== "string" || changes.comments.length > 2000)) issues.push("comments must be at most 2000 characters");
  if (changes.evidenceReferences !== undefined && (!Array.isArray(changes.evidenceReferences) || changes.evidenceReferences.length > 20 || changes.evidenceReferences.some((r) => typeof r !== "string" || r.trim() === "" || r.length > 200))) issues.push("evidenceReferences must list up to 20 references of up to 200 characters");
  return issues;
}

export class SupplierPerformance {
  #p: SupplierPerformanceProps;

  private constructor(props: SupplierPerformanceProps) {
    this.#p = copy(props);
  }

  /** ODD createPerformanceRecord(): starts In Progress; scores may be added now or later. */
  static create(input: { performanceId: string; supplierId: string; contractId: string; evaluatorId: string; now: Date; changes?: PerformanceChanges }): SupplierPerformance {
    const record = new SupplierPerformance({
      performanceId: input.performanceId,
      supplierId: input.supplierId,
      contractId: input.contractId,
      evaluatorId: input.evaluatorId,
      deliveryScore: null,
      qualityScore: null,
      complianceScore: null,
      communicationScore: null,
      overallScore: null,
      comments: "",
      evidenceReferences: [],
      evaluationDate: input.now,
      status: "In Progress",
      version: 1,
      statusHistory: [{ status: "In Progress", at: input.now, by: input.evaluatorId }],
    });
    if (input.changes) record.update(input.changes, input.evaluatorId, input.now, false);
    return record;
  }

  static restore(props: SupplierPerformanceProps): SupplierPerformance {
    return new SupplierPerformance(props);
  }

  /** ODD evaluateDelivery/evaluateQuality/evaluateCompliance/addComments. Not once Completed. */
  update(changes: PerformanceChanges, _by: string, now: Date, bump = true): void {
    if (this.#p.status === "Completed") throw new InvalidPerformanceStatusException("update");
    const issues = check(changes);
    if (issues.length > 0) throw new InvalidPerformanceDataException(issues);
    const next = { ...this.#p };
    for (const f of SCORE_FIELDS) if (changes[f] !== undefined) next[f] = changes[f]!;
    if (changes.comments !== undefined) next.comments = changes.comments.trim();
    if (changes.evidenceReferences !== undefined) next.evidenceReferences = changes.evidenceReferences.map((r) => r.trim());
    this.#p = { ...next, evaluationDate: now, version: bump ? this.#p.version + 1 : this.#p.version };
  }

  /** ODD completeEvaluation() + calculateOverallScore(): needs all four scores and comments. */
  complete(by: string, now: Date): void {
    if (this.#p.status === "Completed") throw new InvalidPerformanceStatusException("complete");
    const missing = SCORE_FIELDS.filter((f) => this.#p[f] === null);
    const issues: string[] = [];
    if (missing.length > 0) issues.push(`these scores are required: ${missing.join(", ")}`);
    if (this.#p.comments.trim() === "") issues.push("comments explaining the assessment are required");
    if (issues.length > 0) throw new InvalidPerformanceDataException(issues);
    const mean = SCORE_FIELDS.reduce((sum, f) => sum + (this.#p[f] as number), 0) / SCORE_FIELDS.length;
    this.#p = { ...this.#p, overallScore: Math.round(mean * 100) / 100, status: "Completed", evaluationDate: now, version: this.#p.version + 1, statusHistory: [...this.#p.statusHistory, { status: "Completed", at: now, by }] };
  }

  get performanceId(): string { return this.#p.performanceId; }
  get supplierId(): string { return this.#p.supplierId; }
  get contractId(): string { return this.#p.contractId; }
  get evaluatorId(): string { return this.#p.evaluatorId; }
  get status(): PerformanceStatus { return this.#p.status; }
  get version(): number { return this.#p.version; }
  get overallScore(): number | null { return this.#p.overallScore; }

  toProps(): SupplierPerformanceProps {
    return copy(this.#p);
  }

  toJSON() {
    const p = this.toProps();
    return { ...p, evaluationDate: p.evaluationDate.toISOString(), statusHistory: p.statusHistory.map((h) => ({ ...h, at: h.at.toISOString() })) };
  }
}
