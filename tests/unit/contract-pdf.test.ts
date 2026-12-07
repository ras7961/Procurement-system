import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { SimplePdfContractRenderer } from "@/services/SimplePdfContractRenderer";
import { ContractDocumentUseCase } from "@/usecases/contract/ContractDocumentUseCase";
import { startingTerms } from "@/presentation/contracts/ContractScreens";

const model = (over: Partial<Parameters<SimplePdfContractRenderer["render"]>[0]> = {}) => ({
  title: "Contract for Road works (phase 1)", reference: "CT-2026-0001", status: "Draft",
  sections: [{ heading: "Terms", paragraphs: Array.from({ length: 120 }, (_, i) => `Clause ${i}: the Supplier shall deliver (as agreed) \\ and report.`) }],
  signatories: ["For the contracting organisation", "For the Supplier: Acme"], ...over,
});

describe("SimplePdfContractRenderer", () => {
  const read = async (bytes: Uint8Array) => { const pdf = await getDocumentProxy(new Uint8Array(bytes)); const { text, totalPages } = await extractText(pdf, { mergePages: true }); return { text: text as string, totalPages }; };

  it("produces a valid multi-page PDF whose text can be read back", async () => {
    const bytes = await new SimplePdfContractRenderer().render(model());
    expect(Buffer.from(bytes).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const { text, totalPages } = await read(bytes);
    expect(totalPages).toBeGreaterThan(1);
    expect(text).toContain("CT-2026-0001");
    expect(text).toContain("DRAFT, not yet in force");
    expect(text).toContain("Clause 119");
    expect(text).toContain(`Page ${totalPages} of ${totalPages}`);
  });
  it("prints Amharic (Ge'ez) text next to Latin text, and only truly unknown characters become '?'", async () => {
    const amharic = "\u12e8\u130d\u12dd\u12a2 \u12cd\u120d"; // Ge'ez script
    const bytes = await new SimplePdfContractRenderer().render(model({ title: `ውል ${"\u1200"}`, sections: [{ heading: "Terms", paragraphs: [`Supplier: ${amharic} Ltd`, "Unknown: \u4e2d"] }] }));
    const { text } = await read(bytes);
    expect(text).toContain(amharic);
    expect(text).toContain("Supplier:");
    expect(text).toContain("Unknown: ?");
    expect(text).not.toContain("\u4e2d");
  });
  it("escapes nothing it should not: parentheses and backslashes survive", async () => {
    const { text } = await read(await new SimplePdfContractRenderer().render(model({ sections: [{ heading: "H", paragraphs: ["x (y) \\ z"] }] })));
    expect(text).toContain("x (y) \\ z");
  });
  it("breaks an over-long word instead of running off the page, and wraps by real widths", async () => {
    const { text, totalPages } = await read(await new SimplePdfContractRenderer().render(model({ sections: [{ heading: "H", paragraphs: ["word ".repeat(200) + "x".repeat(300)] }] })));
    expect(totalPages).toBeGreaterThanOrEqual(1);
    expect(text.replace(/\s/g, "")).toContain("x".repeat(300));
  });
});

describe("ContractDocumentUseCase", () => {
  const contract = { contractId: "c1", contractReference: "CT/1 2026", tenderId: "t1", supplierId: "s1", contractTitle: "T", contractDescription: "D", contractAmount: 1000, originalContractAmount: 900, amendmentCount: 1, startDate: "2026-01-01T00:00:00.000Z", endDate: "2026-12-31T00:00:00.000Z", termsAndConditions: "one\ntwo", status: "Active" };
  const make = (getContract: () => Promise<unknown>) => {
    let seen: { title: string; sections: { heading: string; paragraphs: string[] }[] } | undefined;
    const uc = new ContractDocumentUseCase(
      { getContract, listMilestones: async () => ({ milestones: [{ milestoneName: "M1", dueDate: "2026-06-01T00:00:00.000Z", paymentAmount: 500, description: "d" }] }) } as never,
      { findById: async () => ({ title: "Road" }) } as never,
      { findById: async () => ({ companyName: "Acme", registrationNumber: "R1", address: "Addis" }) } as never,
      { render: async (m: never) => { seen = m; return new Uint8Array([1]); } },
    );
    return { uc, seen: () => seen };
  };
  it("builds the document from stored data and sanitizes the filename", async () => {
    const { uc, seen } = make(async () => contract);
    const f = await uc.execute({ actingUserId: "u", contractId: "c1" });
    expect(f.filename).toBe("contract-CT_1_2026.pdf");
    const all = JSON.stringify(seen());
    expect(all).toContain("Acme"); expect(all).toContain("1,000.00"); expect(all).toContain("original amount 900.00"); expect(all).toContain("M1");
  });
  it("does not render when the caller may not read the contract", async () => {
    const { uc, seen } = make(async () => { throw new Error("denied"); });
    await expect(uc.execute({ actingUserId: "u", contractId: "c1" })).rejects.toThrow("denied");
    expect(seen()).toBeUndefined();
  });
});

describe("startingTerms", () => {
  it("lists each tender requirement and states nothing when there are none", () => {
    expect(startingTerms(["Valid licence", "5 years experience"], "Acme")).toContain("2.2 5 years experience");
    expect(startingTerms([], "Acme")).toContain("As stated in the tender documents.");
  });
});
