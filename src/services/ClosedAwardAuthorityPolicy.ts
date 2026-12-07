import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";

/** The policy until the owner decides who may assign award approval authority: nobody. Replace this one wiring line when decided. */
export class ClosedAwardAuthorityPolicy implements AwardAuthorityPolicyInterface {
  async canAdministerAuthority(): Promise<boolean> {
    return false;
  }
}
