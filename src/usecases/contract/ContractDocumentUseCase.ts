import type { ContractPdfRendererInterface, ContractDocumentModel } from "@/interfaces/services/ContractPdfRendererInterface";
import type { SupplierRepositoryInterface } from "@/interfaces/repositories/SupplierRepositoryInterface";
import type { TenderRepositoryInterface } from "@/interfaces/repositories/TenderRepositoryInterface";
import type { ContractAdministrationUseCase } from "./ContractAdministrationUseCase";

const date = (iso: string) => iso.slice(0, 10);
const amount = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Stage 16: the downloadable contract. It reads the contract and its milestones ONLY through ContractAdministrationUseCase, so exactly the
 * people who may read the contract (contract:read, the Broker who owns it, the Supplier it names, never a Draft for a Supplier) may download
 * it; anyone else gets the same "not found" as for the contract itself. It changes nothing and records nothing. The PDF restates the stored
 * terms; it does not invent clauses. A Draft contract is clearly marked as a draft.
 */
export class ContractDocumentUseCase {
  constructor(
    private readonly contracts: ContractAdministrationUseCase,
    private readonly tenders: TenderRepositoryInterface,
    private readonly suppliers: SupplierRepositoryInterface,
    private readonly renderer: ContractPdfRendererInterface,
  ) {}

  async execute(input: { actingUserId: string; contractId: string }): Promise<{ filename: string; bytes: Uint8Array }> {
    const contract = await this.contracts.getContract(input); // authorization + visibility
    const { milestones } = await this.contracts.listMilestones(input);
    const supplier = await this.suppliers.findById(contract.supplierId);
    const tender = await this.tenders.findById(contract.tenderId);

    const parties = [`Contracting organisation: ${tender ? `the organisation that issued tender "${tender.title}"` : "the issuing organisation"}`];
    parties.push(supplier ? `Supplier: ${supplier.companyName} (registration no. ${supplier.registrationNumber}), ${supplier.address}` : "Supplier: as named in the award");

    const model: ContractDocumentModel = {
      title: contract.contractTitle,
      reference: contract.contractReference,
      status: contract.status,
      sections: [
        { heading: "Parties", paragraphs: parties },
        { heading: "Subject of the contract", paragraphs: [contract.contractDescription] },
        { heading: "Value and period", paragraphs: [
          `Contract amount: ${amount(contract.contractAmount)}${contract.amendmentCount > 0 ? ` (original amount ${amount(contract.originalContractAmount)}, ${contract.amendmentCount} amendment(s))` : ""}`,
          `Start date: ${date(contract.startDate)}`,
          `End date: ${date(contract.endDate)}`,
        ] },
        { heading: "Terms and conditions", paragraphs: contract.termsAndConditions.split(/\r?\n/) },
        ...(milestones.length > 0 ? [{ heading: "Milestones and payments", paragraphs: milestones.map((m, i) => `${i + 1}. ${m.milestoneName} - due ${date(m.dueDate)} - payment ${amount(m.paymentAmount)}. ${m.description}`) }] : []),
      ],
      signatories: ["For the contracting organisation", `For the Supplier${supplier ? `: ${supplier.companyName}` : ""}`],
    };
    const safe = contract.contractReference.replace(/[^A-Za-z0-9._-]/g, "_") || "contract";
    return { filename: `contract-${safe}.pdf`, bytes: await this.renderer.render(model) };
  }
}
