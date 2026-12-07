import { Award, type AwardProps } from "@/entities/Award";
import { AwardRepositoryException } from "@/entities/exceptions";
import { toDomainDate } from "./userDocumentMapper";

/** Stored form: `_id` is the award id; every other field is the entity's own property. Corrupt stored data becomes a safe exception. */
export type AwardDocument = Omit<AwardProps, "awardId"> & { _id: string };

export function toAwardDocument(a: Award): AwardDocument {
  const { awardId, ...rest } = a.toProps();
  return { _id: awardId, ...rest };
}

export function toAward(d: AwardDocument): Award {
  try {
    return Award.restore({
      awardId: d._id, tenderId: d.tenderId, evaluationReportId: d.evaluationReportId, recommendedBidId: d.recommendedBidId,
      selectedSupplierId: d.selectedSupplierId, status: d.status, createdAt: toDomainDate(d.createdAt), createdBy: d.createdBy,
      updatedAt: toDomainDate(d.updatedAt), version: d.version,
    });
  } catch (error) {
    throw new AwardRepositoryException({ cause: error, details: { reason: "stored award is invalid" } });
  }
}
