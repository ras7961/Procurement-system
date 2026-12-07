import type { AwardCreationPolicyInterface } from "@/interfaces/services/AwardCreationPolicyInterface";

/** The policy until the owner decides who may create awards: nobody. */
export class ClosedAwardCreationPolicy implements AwardCreationPolicyInterface {
  async canCreateAward(): Promise<boolean> {
    return false;
  }
}
