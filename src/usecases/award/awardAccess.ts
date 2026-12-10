import type { Award } from "@/entities/Award";
import { UnauthorizedAccessException } from "@/entities/exceptions";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

/**
 * The broker the Administrator named to approve a tender's award (an Active, unexpired authority), or null. The approver may READ the
 * tender and its evaluation for that tender only (so they can check before deciding); they never gain any other tender or any write.
 */
export async function approverIdOf(authorities: AwardApprovalAuthorityRepositoryInterface | undefined, tenderId: string, now: Date = new Date()): Promise<string | null> {
  if (!authorities) return null;
  const active = (await authorities.findAll({ tenderId, status: "Active" })).filter((a) => a.isEffective(now));
  return active[0]?.userId ?? null;
}

/** True when `userId` is an active, unexpired approver of that tender. */
export async function isApproverOf(authorities: AwardApprovalAuthorityRepositoryInterface | undefined, tenderId: string, userId: string, now: Date = new Date()): Promise<boolean> {
  if (!authorities) return false;
  const found = await authorities.findActiveByUserAndTender(userId, tenderId);
  return found !== null && found.isEffective(now);
}

export type AwardReader = { userId: string; roleName: string };

/**
 * Read access to awards reuses the existing evaluation read rule exactly (permission `evaluation:read`, no new permission):
 * the Administrator sees all, the approver broker the awards they must decide (and, once Approved, the tender's own broker), a committee member those of tenders where they hold a
 * counted (Active, conflict-free) assignment. Suppliers and anyone else are refused; out-of-scope awards look like "not found".
 */
export function createAwardAccess(authorization: AuthorizeUseCase, tenders: TenderRepositoryInterface, assignments: CommitteeAssignmentRepositoryInterface, authorities?: AwardApprovalAuthorityRepositoryInterface, decisions?: AwardDecisionRepositoryInterface) {
  async function reader(actingUserId: unknown): Promise<AwardReader> {
    const granted = await authorization.execute({ userId: actingUserId as string, permission: "evaluation:read" });
    const { roleName } = granted.user;
    if (roleName === "Administrator" || roleName === "Procurement Broker" || roleName === "Evaluation Committee") return { userId: granted.user.userId, roleName };
    throw new UnauthorizedAccessException();
  }
  async function decidedByMe(who: AwardReader, award: Award): Promise<boolean> {
    if (!decisions) return false;
    const history = await decisions.findByAwardId(award.awardId);
    return history.some((d) => d.toJSON().decidedBy === who.userId);
  }
  async function mayRead(who: AwardReader, award: Award): Promise<boolean> {
    if (who.roleName === "Administrator") return true;
    const tender = await tenders.findById(award.tenderId);
    if (tender === null) return false;
    if (who.roleName === "Procurement Broker") {
      // A pending, rejected or returned award is private to its approver. The tender's own broker sees it once it is Approved, to create the contract.
      if (await isApproverOf(authorities, tender.tenderId, who.userId)) return true;
      if (tender.brokerId === who.userId && award.status === "Approved") return true;
      // Keep decided awards visible to the broker who actually decided them (even if authority expired/revoked).
      return await decidedByMe(who, award);
    }
    return (await assignments.findByTenderAndEvaluator(tender.tenderId, who.userId))?.isCounted === true;
  }
  return { reader, mayRead };
}
