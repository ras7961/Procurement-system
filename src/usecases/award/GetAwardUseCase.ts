import { AwardNotFoundException } from "@/entities/exceptions";
import type { AwardRepositoryInterface } from "@/interfaces/repositories/AwardRepositoryInterface";
import type { CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import type { AwardDecisionRepositoryInterface } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import { createAwardAccess } from "./awardAccess";

/** Reads one award, only if the caller may see its tender (see awardAccess). */
export class GetAwardUseCase {
  private readonly access;
  constructor(authorization: AuthorizeUseCase, tenders: TenderRepositoryInterface, assignments: CommitteeAssignmentRepositoryInterface, private readonly awards: AwardRepositoryInterface, private readonly decisions?: AwardDecisionRepositoryInterface, authorities?: AwardApprovalAuthorityRepositoryInterface) {
    this.access = createAwardAccess(authorization, tenders, assignments, authorities);
  }

  async execute(input: { actingUserId: string; awardId: string }) {
    const who = await this.access.reader(input?.actingUserId);
    if (typeof input.awardId !== "string" || !/^\S{1,100}$/.test(input.awardId)) throw new AwardNotFoundException();
    const award = await this.awards.findById(input.awardId);
    if (award === null || !(await this.access.mayRead(who, award))) throw new AwardNotFoundException();
    const history = this.decisions ? (await this.decisions.findByAwardId(award.awardId)).map((d) => d.toJSON()) : undefined;
    return history ? { ...award.toJSON(), decisions: history } : award.toJSON();
  }
}
