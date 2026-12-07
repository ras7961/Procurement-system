import { Contract, type ContractProps } from "@/entities/Contract";
import { ContractAmendment, type ContractAmendmentProps } from "@/entities/ContractAmendment";
import { ContractMilestone, type ContractMilestoneProps } from "@/entities/ContractMilestone";
import { ContractRepositoryException } from "@/entities/exceptions";
import { SupplierPerformance, type SupplierPerformanceProps } from "@/entities/SupplierPerformance";
import { toDomainDate } from "./userDocumentMapper";

/** Stored form: the domain id is `_id`; everything else is the entity's own properties. Corrupt stored data becomes a safe exception. */
type Doc<P, K extends keyof P> = Omit<P, K> & { _id: string };
export type ContractDocument = Doc<ContractProps, "contractId">;
export type MilestoneDocument = Doc<ContractMilestoneProps, "milestoneId">;
export type AmendmentDocument = Doc<ContractAmendmentProps, "amendmentId">;
export type PerformanceDocument = Doc<SupplierPerformanceProps, "performanceId">;

const date = (v: unknown) => toDomainDate(v);
const optDate = (v: unknown) => (v === null || v === undefined ? null : toDomainDate(v));
const guard = <T>(what: string, build: () => T): T => {
  try {
    return build();
  } catch (error) {
    throw new ContractRepositoryException({ cause: error, details: { reason: `stored ${what} is invalid` } });
  }
};

export function toContractDocument(c: Contract): ContractDocument {
  const { contractId, ...rest } = c.toProps();
  return { _id: contractId, ...rest };
}
export function toContract(d: ContractDocument): Contract {
  return guard("contract", () => {
    const { _id, ...rest } = d;
    return Contract.restore({ ...rest, contractId: String(_id), startDate: date(rest.startDate), endDate: date(rest.endDate), createdAt: date(rest.createdAt), updatedAt: date(rest.updatedAt), history: rest.history.map((h) => ({ ...h, at: date(h.at) })) });
  });
}

export function toMilestoneDocument(m: ContractMilestone): MilestoneDocument {
  const { milestoneId, ...rest } = m.toProps();
  return { _id: milestoneId, ...rest };
}
export function toMilestone(d: MilestoneDocument): ContractMilestone {
  return guard("milestone", () => {
    const { _id, ...rest } = d;
    return ContractMilestone.restore({
      ...rest,
      milestoneId: String(_id),
      dueDate: date(rest.dueDate),
      originalDueDate: date(rest.originalDueDate),
      completionDate: optDate(rest.completionDate),
      deliverableSubmittedAt: optDate(rest.deliverableSubmittedAt),
      verifiedAt: optDate(rest.verifiedAt),
      createdAt: date(rest.createdAt),
      updatedAt: date(rest.updatedAt),
      history: rest.history.map((h) => ({ ...h, at: date(h.at) })),
    });
  });
}

export function toAmendmentDocument(a: ContractAmendment): AmendmentDocument {
  const { amendmentId, ...rest } = a.toProps();
  return { _id: amendmentId, ...rest };
}
export function toAmendment(d: AmendmentDocument): ContractAmendment {
  return guard("amendment", () => {
    const { _id, ...rest } = d;
    return ContractAmendment.restore({ ...rest, amendmentId: String(_id), effectiveDate: date(rest.effectiveDate), recordedAt: date(rest.recordedAt) });
  });
}

export function toPerformanceDocument(p: SupplierPerformance): PerformanceDocument {
  const { performanceId, ...rest } = p.toProps();
  return { _id: performanceId, ...rest };
}
export function toPerformance(d: PerformanceDocument): SupplierPerformance {
  return guard("performance record", () => {
    const { _id, ...rest } = d;
    return SupplierPerformance.restore({ ...rest, performanceId: String(_id), evaluationDate: date(rest.evaluationDate), statusHistory: rest.statusHistory.map((h) => ({ ...h, at: date(h.at) })) });
  });
}
