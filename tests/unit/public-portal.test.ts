import { beforeAll, describe, expect, it } from "vitest";
import { PublicPortalController } from "@/controllers/PublicPortalController";
import { PUBLIC_STATUSES, PublicPortalUseCase } from "@/usecases/publicportal/PublicPortalUseCase";
import { Supplier } from "@/entities/Supplier";
import { Award } from "@/entities/Award";
import { InMemoryAwardRepository } from "../support/InMemoryAwardRepository";
import { InMemorySupplierRepository } from "../support/InMemorySupplierRepository";
import { InMemoryTenderRepository } from "../support/InMemoryTenderRepository";
import { makeTender, TENDER_NOW } from "../support/fixtures";

const tenders = new InMemoryTenderRepository();
const awards = new InMemoryAwardRepository();
const suppliers = new InMemorySupplierRepository();
const contract = { status: "Active", toJSON: () => ({ originalContractAmount: 777000 }) };
let contractsByTender: Record<string, unknown> = {};
const portal = new PublicPortalUseCase(tenders, awards, { findByTenderId: async (id: string) => contractsByTender[id] ?? null } as never, suppliers, () => new Date("2030-03-01T00:00:00Z"));
const controller = new PublicPortalController(portal, { logger: { error: () => undefined } } as never);
const ids: Record<string, string> = {};

beforeAll(async () => {
  for (const [key, make] of Object.entries({
    draft: (t: ReturnType<typeof makeTender>) => t,
    published: (t: ReturnType<typeof makeTender>) => t.publish(TENDER_NOW),
    closed: (t: ReturnType<typeof makeTender>) => { t.publish(TENDER_NOW); t.close(new Date("2030-02-11")); },
    awarded: (t: ReturnType<typeof makeTender>) => { t.publish(TENDER_NOW); t.close(new Date("2030-02-11")); },
  })) {
    const t = makeTender({ title: `Tender ${key}`, brokerId: "broker-SECRET" });
    make(t);
    ids[key] = (await tenders.create(t)).tenderId;
    if (key === "awarded") await tenders.updateStatus(ids[key]!, "Awarded");
  }
  const cancelled = makeTender({ title: "Tender cancelled" });
  cancelled.publish(TENDER_NOW); cancelled.cancel();
  ids.cancelled = (await tenders.create(cancelled)).tenderId;
  const supplier = await suppliers.create(Supplier.register({ supplierId: "s-win", userId: "u-win", companyName: "Winning Builders PLC", registrationNumber: "REG-1", email: "private@secret.example", phoneNumber: "+251 11 123 4567", address: "Secret address", registrationDate: TENDER_NOW }));
  const award = Award.create({ awardId: "a1", tenderId: ids.awarded!, evaluationReportId: "r", recommendedBidId: "bid-SECRET", selectedSupplierId: supplier.supplierId, createdBy: "admin-SECRET", now: TENDER_NOW });
  award.applyDecision("Approved", TENDER_NOW);
  await awards.create(award);
  contractsByTender = { [ids.awarded!]: contract };
});

const get = async (res: Response) => ({ status: res.status, body: await res.json(), headers: res.headers });

describe("public transparency portal", () => {
  it("lists only Published, Closed and Awarded tenders, hides Drafts and Cancelled ones", async () => {
    const { body } = await get(await controller.listTenders(new Request("https://x/api/public/tenders")));
    const titles = body.data.tenders.map((t: { title: string }) => t.title).sort();
    expect(titles).toEqual(["Tender awarded", "Tender closed", "Tender published"]);
    expect(PUBLIC_STATUSES).toEqual(["Published", "Closed", "Awarded"]);
  });
  it("exposes only the allow-listed fields: no budget, broker, bids, supplier contact data or ids of people", async () => {
    const res = await get(await controller.listTenders(new Request("https://x/api/public/tenders?status=Awarded")));
    const raw = JSON.stringify(res.body);
    expect(Object.keys(res.body.data.tenders[0]).sort()).toEqual(["award", "category", "description", "evaluationCriteria", "publicationDate", "requirements", "status", "submissionDeadline", "tenderId", "title"]);
    expect(Object.keys(res.body.data.tenders[0].award).sort()).toEqual(["awardedOn", "contractAmount", "supplierName"]);
    expect(res.body.data.tenders[0].award).toMatchObject({ supplierName: "Winning Builders PLC", contractAmount: 777000 });
    for (const secret of ["broker-SECRET", "bid-SECRET", "admin-SECRET", "private@secret.example", "Secret address", "REG-1", "u-win", "estimatedBudget", "250000", "brokerId"]) expect(raw).not.toContain(secret);
    expect(res.headers.get("cache-control")).toMatch(/public/);
  });
  it("gives no award information until the award is approved", async () => {
    const t = makeTender({ title: "Pending award" });
    t.publish(TENDER_NOW); t.close(new Date("2030-02-11"));
    const id = (await tenders.create(t)).tenderId;
    await tenders.updateStatus(id, "Awarded");
    await awards.create(Award.create({ awardId: "a2", tenderId: id, evaluationReportId: "r2", recommendedBidId: "b", selectedSupplierId: "s-win", createdBy: "x", now: TENDER_NOW }));
    expect((await portal.getTender(id)).award).toBeNull();
  });
  it("answers a Draft, a Cancelled or an unknown tender with the same 404", async () => {
    for (const id of [ids.draft!, ids.cancelled!, "nope", "bad id"]) {
      const r = await get(await controller.getTender(new Request("https://x"), id));
      expect(r.status).toBe(404);
    }
    expect((await get(await controller.getTender(new Request("https://x"), ids.published!))).status).toBe(200);
  });
  it("rejects bad query values and bounds page size", async () => {
    expect((await get(await controller.listTenders(new Request("https://x/api/public/tenders?status=Draft")))).status).toBe(400);
    expect((await get(await controller.listTenders(new Request("https://x/api/public/tenders?limit=abc")))).status).toBe(400);
    expect((await portal.listTenders({ limit: 100000 })).limit).toBe(50);
  });
  it("computes statistics from public tenders only, with no per-tender bid figures", async () => {
    const stats = (await get(await controller.statistics())).body.data;
    expect(stats.tendersByStatus.Published).toBeGreaterThanOrEqual(1);
    expect(stats.tendersByStatus.Awarded).toBeGreaterThanOrEqual(1);
    expect(stats.awardedContracts).toMatchObject({ count: expect.any(Number), totalAmount: expect.any(Number) });
    expect(JSON.stringify(stats)).not.toMatch(/Tender draft|Tender cancelled|bid/i);
  });
});
