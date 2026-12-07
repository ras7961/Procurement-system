import { AwardApprovalAuthority, type AwardApprovalAuthorityProps } from "@/entities/AwardApprovalAuthority";
import { AwardAuthorityRepositoryException } from "@/entities/exceptions";
import { toDomainDate } from "./userDocumentMapper";

/**
 * Stored form: `_id` is the authority id. `tenderId` is copied out of the scope for indexing, and `activeKey` ("userId|tenderId")
 * exists ONLY while the authority is Active (null afterwards). A unique partial index on `activeKey` is what makes
 * "one active authority per user and scope" atomic, even for concurrent assignments.
 */
export type AwardAuthorityDocument = Omit<AwardApprovalAuthorityProps, "authorityId"> & { _id: string; tenderId: string; activeKey: string | null };

export function toAwardAuthorityDocument(a: AwardApprovalAuthority): AwardAuthorityDocument {
  const { authorityId, ...rest } = a.toProps();
  return { _id: authorityId, ...rest, tenderId: rest.scope.tenderId, activeKey: rest.status === "Active" ? `${rest.userId}|${rest.scope.tenderId}` : null };
}

const opt = (v: unknown) => (v === null || v === undefined ? null : toDomainDate(v));

export function toAwardAuthority(d: AwardAuthorityDocument): AwardApprovalAuthority {
  try {
    return AwardApprovalAuthority.restore({
      authorityId: d._id, userId: d.userId, organizationId: d.organizationId ?? null, scope: { type: d.scope.type, tenderId: d.scope.tenderId },
      assignedBy: d.assignedBy, assignedAt: toDomainDate(d.assignedAt), expiresAt: opt(d.expiresAt), status: d.status,
      revokedAt: opt(d.revokedAt), revokedBy: d.revokedBy ?? null, revocationReason: d.revocationReason ?? null, version: d.version,
      events: d.events.map((e) => ({ ...e, at: toDomainDate(e.at), expiresAt: opt(e.expiresAt), reason: e.reason ?? null })),
    });
  } catch (error) {
    throw new AwardAuthorityRepositoryException({ cause: error, details: { reason: "stored award approval authority is invalid" } });
  }
}
