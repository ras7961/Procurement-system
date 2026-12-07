import type { Contract } from "@/entities/Contract";
import { ContractNotFoundException, UnauthorizedAccessException } from "@/entities/exceptions";
import type { ContractRepositoryInterface } from "@/interfaces/repositories/ContractRepositoryInterfaces";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";

export type ContractCaller = { userId: string; roleName: string };

/**
 * Shared access rules of contract administration (no new role or permission is introduced).
 *  - writes need `contract:manage` (Administrator, Procurement Broker) and, for a Broker, ownership of the contract;
 *  - reads need `contract:read`: the Administrator sees all, a Broker their own, a Supplier only its own NON-Draft contracts;
 *  - anything out of scope looks exactly like "not found".
 */
export function createContractAccess(authorization: AuthorizeUseCase, contracts: ContractRepositoryInterface, suppliers: SupplierRepositoryInterface) {
  async function caller(actingUserId: unknown, permission: "contract:manage" | "contract:read"): Promise<ContractCaller> {
    if (typeof actingUserId !== "string" || actingUserId === "") throw new UnauthorizedAccessException();
    const { user } = await authorization.execute({ userId: actingUserId, permission });
    return { userId: user.userId, roleName: user.roleName };
  }

  async function supplierIdOf(who: ContractCaller): Promise<string | null> {
    return (await suppliers.findByUserId(who.userId))?.supplierId ?? null;
  }

  async function mayRead(who: ContractCaller, contract: Contract): Promise<boolean> {
    if (who.roleName === "Administrator") return true;
    if (who.roleName === "Procurement Broker") return contract.brokerId === who.userId;
    if (who.roleName === "Supplier") {
      if (contract.status === "Draft") return false;
      return (await supplierIdOf(who)) === contract.supplierId;
    }
    return false;
  }

  const mayManage = (who: ContractCaller, contract: Contract) => who.roleName === "Administrator" || (who.roleName === "Procurement Broker" && contract.brokerId === who.userId);

  async function load(contractId: unknown, who: ContractCaller, mode: "read" | "manage"): Promise<Contract> {
    if (typeof contractId !== "string" || !/^\S{1,100}$/.test(contractId)) throw new ContractNotFoundException();
    const contract = await contracts.findById(contractId);
    if (contract === null) throw new ContractNotFoundException();
    const allowed = mode === "read" ? await mayRead(who, contract) : mayManage(who, contract);
    if (!allowed) throw new ContractNotFoundException();
    return contract;
  }

  return { caller, mayRead, load, supplierIdOf };
}
export type ContractAccess = ReturnType<typeof createContractAccess>;
