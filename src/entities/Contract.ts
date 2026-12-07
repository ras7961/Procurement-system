import { InvalidContractDataException, InvalidContractDateException, InvalidContractStatusException } from "./exceptions";

/**
 * ODD: entities.Contract. The agreement between the public organization and the selected supplier for one awarded tender.
 *
 * Lifecycle (SRS Activity Diagram 4; ODD status Draft, Active, Completed, Terminated, Suspended):
 *   Draft -> Active (activate)            Active -> Suspended | Completed | Terminated
 *   Suspended -> Active (resume) | Terminated        Completed and Terminated are final.
 *
 * TERMS AND HISTORY. While the contract is Draft its terms can be edited directly (it is not official yet). Once it is Active, the
 * official terms (value, end date, terms and conditions, description) change ONLY through a recorded amendment (applyAmendment),
 * which keeps the previous values. `originalContractAmount` never changes after activation. Every change is added to `history`
 * with who, when and what, so nothing is overwritten silently. `version` increases on every change; repositories use it for
 * conditional (optimistic-concurrency) writes.
 *
 * AWARD ORIGIN (Stage 6D). A contract is created only from an Approved award. awardId, evaluationReportId, bidId, tenderId and supplierId
 * are copied from the stored award by the use case, are required here, and no operation of this entity changes them (the repository
 * also never writes them on update).
 *
 * Decisions where the documents are silent (documented in the Stage 5 report): contractReference is generated (CT-<year>-<id prefix>);
 * a contract can be completed only when it has no unfinished milestones; the system, not the client, sets tender, broker and creator.
 */
export const CONTRACT_STATUSES = ["Draft", "Active", "Completed", "Terminated", "Suspended"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export const AMENDABLE_FIELDS = ["contractAmount", "endDate", "termsAndConditions", "contractDescription"] as const;
export type AmendableField = (typeof AMENDABLE_FIELDS)[number];

export const MAX_AMOUNT = 1e15;
export const MAX_HISTORY_ENTRIES = 500;

export type ContractAction = "activate" | "suspend" | "resume" | "terminate" | "complete";
const TRANSITIONS: Record<ContractAction, { from: readonly ContractStatus[]; to: ContractStatus }> = {
  activate: { from: ["Draft"], to: "Active" },
  suspend: { from: ["Active"], to: "Suspended" },
  resume: { from: ["Suspended"], to: "Active" },
  terminate: { from: ["Active", "Suspended"], to: "Terminated" },
  complete: { from: ["Active"], to: "Completed" },
};

export interface ContractHistoryEntry {
  at: Date;
  by: string;
  action: string;
  from: string | null;
  to: string | null;
  note: string | null;
  /** Previous and new values for edits and amendments. */
  changes: Array<{ field: string; previousValue: string | number; newValue: string | number }> | null;
}

export interface ContractProps {
  contractId: string;
  contractReference: string;
  tenderId: string;
  supplierId: string;
  /** Award origin (immutable): the approved award, its evaluation report and the winning bid this contract was created from. */
  awardId: string;
  evaluationReportId: string;
  bidId: string;
  /** Copied from the tender at creation so access checks and lists need no tender lookup. */
  brokerId: string;
  contractTitle: string;
  contractDescription: string;
  contractAmount: number;
  originalContractAmount: number;
  startDate: Date;
  endDate: Date;
  termsAndConditions: string;
  status: ContractStatus;
  version: number;
  amendmentCount: number;
  createdAt: Date;
  createdBy: string;
  updatedAt: Date;
  history: ContractHistoryEntry[];
}

export interface ContractTerms {
  contractTitle: string;
  contractDescription: string;
  contractAmount: number;
  startDate: Date;
  endDate: Date;
  termsAndConditions: string;
}

export type AmendmentChanges = Partial<Pick<ContractTerms, "contractAmount" | "endDate" | "termsAndConditions" | "contractDescription">>;

function validateTerms(t: ContractTerms): void {
  const issues: string[] = [];
  if (typeof t.contractTitle !== "string" || t.contractTitle.trim() === "" || t.contractTitle.length > 200) issues.push("contractTitle must be 1 to 200 characters");
  if (typeof t.contractDescription !== "string" || t.contractDescription.trim() === "" || t.contractDescription.length > 5000) issues.push("contractDescription must be 1 to 5000 characters");
  if (typeof t.termsAndConditions !== "string" || t.termsAndConditions.trim() === "" || t.termsAndConditions.length > 20000) issues.push("termsAndConditions must be 1 to 20000 characters");
  if (typeof t.contractAmount !== "number" || !Number.isFinite(t.contractAmount) || t.contractAmount <= 0 || t.contractAmount > MAX_AMOUNT) issues.push("contractAmount must be a positive number");
  if (issues.length > 0) throw new InvalidContractDataException(issues);
  if (!(t.startDate instanceof Date) || Number.isNaN(t.startDate.getTime()) || !(t.endDate instanceof Date) || Number.isNaN(t.endDate.getTime())) throw new InvalidContractDateException("startDate and endDate must be valid dates");
  if (t.endDate.getTime() <= t.startDate.getTime()) throw new InvalidContractDateException("endDate must be after startDate");
}

function validateOrigin(o: { awardId: unknown; evaluationReportId: unknown; bidId: unknown; tenderId: unknown; supplierId: unknown }): void {
  const missing = (Object.keys({ awardId: 0, evaluationReportId: 0, bidId: 0, tenderId: 0, supplierId: 0 }) as Array<keyof typeof o>).filter((k) => typeof o[k] !== "string" || (o[k] as string).trim() === "");
  if (missing.length > 0) throw new InvalidContractDataException([`the award origin is required: ${missing.join(", ")}`]);
}

const copyHistory = (h: ContractHistoryEntry[]) => h.map((e) => ({ ...e, at: new Date(e.at), changes: e.changes === null ? null : e.changes.map((c) => ({ ...c })) }));

export class Contract {
  #p: ContractProps;

  private constructor(props: ContractProps) {
    this.#p = { ...props, startDate: new Date(props.startDate), endDate: new Date(props.endDate), createdAt: new Date(props.createdAt), updatedAt: new Date(props.updatedAt), history: copyHistory(props.history) };
  }

  /** ODD createContract(). Starts as Draft. The caller (use case) has already checked the tender outcome. */
  static create(input: ContractTerms & { contractId: string; tenderId: string; supplierId: string; awardId: string; evaluationReportId: string; bidId: string; brokerId: string; createdBy: string; now: Date }): Contract {
    validateTerms(input);
    validateOrigin(input);
    return new Contract({
      contractId: input.contractId,
      contractReference: `CT-${input.now.getUTCFullYear()}-${input.contractId.replace(/-/g, "").slice(0, 8).toUpperCase()}`,
      tenderId: input.tenderId,
      supplierId: input.supplierId,
      awardId: input.awardId,
      evaluationReportId: input.evaluationReportId,
      bidId: input.bidId,
      brokerId: input.brokerId,
      contractTitle: input.contractTitle.trim(),
      contractDescription: input.contractDescription.trim(),
      contractAmount: input.contractAmount,
      originalContractAmount: input.contractAmount,
      startDate: input.startDate,
      endDate: input.endDate,
      termsAndConditions: input.termsAndConditions.trim(),
      status: "Draft",
      version: 1,
      amendmentCount: 0,
      createdAt: input.now,
      createdBy: input.createdBy,
      updatedAt: input.now,
      history: [{ at: input.now, by: input.createdBy, action: "created", from: null, to: "Draft", note: `from approved award ${input.awardId}`, changes: null }],
    });
  }

  static restore(props: ContractProps): Contract {
    validateOrigin(props);
    return new Contract(props);
  }

  /** ODD updateContract()/updateContractTerms() while Draft. Once official, use applyAmendment. */
  updateDraft(changes: Partial<ContractTerms>, by: string, now: Date): void {
    if (this.#p.status !== "Draft") throw new InvalidContractStatusException(this.#p.status, "update contract terms directly (record an amendment instead)");
    const next: ContractTerms = {
      contractTitle: changes.contractTitle ?? this.#p.contractTitle,
      contractDescription: changes.contractDescription ?? this.#p.contractDescription,
      contractAmount: changes.contractAmount ?? this.#p.contractAmount,
      startDate: changes.startDate ?? this.#p.startDate,
      endDate: changes.endDate ?? this.#p.endDate,
      termsAndConditions: changes.termsAndConditions ?? this.#p.termsAndConditions,
    };
    validateTerms(next);
    const diffs = diff(this.#p, next);
    if (diffs.length === 0) return;
    this.#p = {
      ...this.#p,
      ...next,
      contractTitle: next.contractTitle.trim(),
      contractDescription: next.contractDescription.trim(),
      termsAndConditions: next.termsAndConditions.trim(),
      originalContractAmount: next.contractAmount,
      ...this.#bump(now),
      history: this.#add({ at: now, by, action: "draft edited", from: null, to: null, note: null, changes: diffs }),
    };
  }

  /** ODD activate/suspend/terminate/complete (+ resume). Suspend and terminate need a reason. */
  transition(action: ContractAction, by: string, now: Date, reason?: string): void {
    const rule = TRANSITIONS[action];
    if (rule === undefined) throw new InvalidContractDataException(["unknown action"]);
    if (!rule.from.includes(this.#p.status)) throw new InvalidContractStatusException(this.#p.status, action);
    const note = reason?.trim() ?? "";
    if ((action === "suspend" || action === "terminate") && note === "") throw new InvalidContractDataException(["a reason is required"]);
    if (note.length > 2000) throw new InvalidContractDataException(["reason must be at most 2000 characters"]);
    this.#p = { ...this.#p, status: rule.to, ...this.#bump(now), history: this.#add({ at: now, by, action, from: this.#p.status, to: rule.to, note: note === "" ? null : note, changes: null }) };
  }

  /**
   * Applies an amendment to an Active or Suspended contract: the old values go into history, the new ones become current,
   * `amendmentCount` increases and its new value is the amendment's sequence number. Returns the recorded changes.
   */
  applyAmendment(changes: AmendmentChanges, by: string, now: Date, reason: string): { sequence: number; changes: NonNullable<ContractHistoryEntry["changes"]> } {
    if (this.#p.status !== "Active" && this.#p.status !== "Suspended") throw new InvalidContractStatusException(this.#p.status, "record an amendment");
    const next: ContractTerms = {
      contractTitle: this.#p.contractTitle,
      contractDescription: changes.contractDescription ?? this.#p.contractDescription,
      contractAmount: changes.contractAmount ?? this.#p.contractAmount,
      startDate: this.#p.startDate,
      endDate: changes.endDate ?? this.#p.endDate,
      termsAndConditions: changes.termsAndConditions ?? this.#p.termsAndConditions,
    };
    validateTerms(next);
    const diffs = diff(this.#p, next);
    if (diffs.length === 0) throw new InvalidContractDataException(["the amendment changes nothing"]);
    const sequence = this.#p.amendmentCount + 1;
    this.#p = {
      ...this.#p,
      contractDescription: next.contractDescription.trim(),
      contractAmount: next.contractAmount,
      endDate: next.endDate,
      termsAndConditions: next.termsAndConditions.trim(),
      amendmentCount: sequence,
      ...this.#bump(now),
      history: this.#add({ at: now, by, action: `amendment ${sequence}`, from: null, to: null, note: reason, changes: diffs }),
    };
    return { sequence, changes: diffs };
  }

  get contractId(): string { return this.#p.contractId; }
  get tenderId(): string { return this.#p.tenderId; }
  get supplierId(): string { return this.#p.supplierId; }
  get awardId(): string { return this.#p.awardId; }
  get evaluationReportId(): string { return this.#p.evaluationReportId; }
  get bidId(): string { return this.#p.bidId; }
  get brokerId(): string { return this.#p.brokerId; }
  get status(): ContractStatus { return this.#p.status; }
  get version(): number { return this.#p.version; }
  get contractAmount(): number { return this.#p.contractAmount; }
  get originalContractAmount(): number { return this.#p.originalContractAmount; }
  get startDate(): Date { return new Date(this.#p.startDate); }
  get endDate(): Date { return new Date(this.#p.endDate); }
  get amendmentCount(): number { return this.#p.amendmentCount; }

  toProps(): ContractProps {
    return { ...this.#p, startDate: new Date(this.#p.startDate), endDate: new Date(this.#p.endDate), createdAt: new Date(this.#p.createdAt), updatedAt: new Date(this.#p.updatedAt), history: copyHistory(this.#p.history) };
  }

  toJSON() {
    const p = this.toProps();
    return {
      ...p,
      startDate: p.startDate.toISOString(),
      endDate: p.endDate.toISOString(),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      history: p.history.map((e) => ({ ...e, at: e.at.toISOString() })),
    };
  }

  #bump(now: Date) {
    return { version: this.#p.version + 1, updatedAt: now };
  }
  #add(entry: ContractHistoryEntry): ContractHistoryEntry[] {
    const history = [...this.#p.history, entry];
    if (history.length > MAX_HISTORY_ENTRIES) throw new InvalidContractDataException(["the contract history is full"]);
    return history;
  }
}

function diff(current: ContractTerms, next: ContractTerms): NonNullable<ContractHistoryEntry["changes"]> {
  const out: NonNullable<ContractHistoryEntry["changes"]> = [];
  const text: Array<keyof ContractTerms> = ["contractTitle", "contractDescription", "termsAndConditions"];
  for (const f of text) if ((current[f] as string).trim() !== (next[f] as string).trim()) out.push({ field: f, previousValue: current[f] as string, newValue: (next[f] as string).trim() });
  if (current.contractAmount !== next.contractAmount) out.push({ field: "contractAmount", previousValue: current.contractAmount, newValue: next.contractAmount });
  for (const f of ["startDate", "endDate"] as const) if (current[f].getTime() !== next[f].getTime()) out.push({ field: f, previousValue: current[f].toISOString(), newValue: next[f].toISOString() });
  return out;
}
