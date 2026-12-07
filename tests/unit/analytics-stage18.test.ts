import { beforeEach, describe, expect, it } from "vitest";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { ProcurementAnalyticsUseCase } from "@/usecases/reporting/ProcurementAnalyticsUseCase";
import { RecordingAnalytics } from "../support/RecordingAnalytics";
import { addUser } from "../support/awardScenario";
import { InMemoryRoleRepository } from "../support/InMemoryRoleRepository";
import { InMemorySupplierRepository } from "../support/InMemorySupplierRepository";
import { InMemoryUserRepository } from "../support/InMemoryUserRepository";

/** IN-MEMORY (fake analytics repository). Proves the Stage 18 report arithmetic and who may run them; MongoDB aggregation is covered elsewhere. */
const NOW = new Date("2030-03-01T12:00:00Z");
const d = (s: string) => new Date(s);
class DataAnalytics extends RecordingAnalytics {
  override async tenderRows() { return ({ truncated: false, rows: [
    { title: "A", category: "Works", status: "Published" as const, createdAt: d("2030-01-01T00:00:00Z"), publicationDate: d("2030-01-03T00:00:00Z"), submissionDeadline: d("2030-01-23T00:00:00Z"), estimatedBudget: 10 },
    { title: "B", category: "Works", status: "Draft" as const, createdAt: d("2030-01-05T00:00:00Z"), publicationDate: null, submissionDeadline: d("2030-02-01T00:00:00Z"), estimatedBudget: 10 },
  ] }) as never; }
  override async bidsByTender() { return ([
    { title: "A", status: "Closed" as const, received: 1, withdrawn: 0 },
    { title: "B", status: "Closed" as const, received: 4, withdrawn: 1 },
    { title: "C", status: "Awarded" as const, received: 2, withdrawn: 2 },
  ]) as never; }
  override async milestoneRows() { return ({ truncated: false, rows: [
    { contractReference: "C1", milestoneName: "m1", dueDate: d("2030-01-10T00:00:00Z"), status: "Completed" as const, completionDate: d("2030-01-09T00:00:00Z"), overdue: false },
    { contractReference: "C1", milestoneName: "m2", dueDate: d("2030-01-20T00:00:00Z"), status: "Completed" as const, completionDate: d("2030-01-25T00:00:00Z"), overdue: false },
    { contractReference: "C1", milestoneName: "m3", dueDate: d("2030-02-10T00:00:00Z"), status: "Pending" as const, completionDate: null, overdue: true },
  ] }) as never; }
  override async contractRows() { return ({ truncated: false, rows: [
    { contractReference: "C1", contractTitle: "t", supplier: "S", status: "Active" as const, startDate: d("2029-01-01T00:00:00Z"), endDate: d("2030-02-01T00:00:00Z"), contractAmount: 5 },
    { contractReference: "C2", contractTitle: "t", supplier: "S", status: "Completed" as const, startDate: d("2029-01-01T00:00:00Z"), endDate: d("2030-02-01T00:00:00Z"), contractAmount: 5 },
  ] }) as never; }
}
let users: InMemoryUserRepository, roles: InMemoryRoleRepository, useCase: ProcurementAnalyticsUseCase;
beforeEach(async () => {
  users = new InMemoryUserRepository(); roles = new InMemoryRoleRepository();
  await new SeedRolesUseCase(roles).execute();
  useCase = new ProcurementAnalyticsUseCase(new AuthorizeUseCase(users, roles), new DataAnalytics(), new InMemorySupplierRepository(), () => NOW);
});
const person = (role: string) => addUser({ users, roles }, role, "Active");
const code = async (run: () => Promise<unknown>) => { try { await run(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };
const val = (r: { summary: { label: string; value: unknown }[] }, label: string) => r.summary.find((s) => s.label === label)?.value;

describe("Stage 18 analytics reports", () => {
  it("tender timelines use recorded dates only; unpublished tenders get no figures", async () => {
    const a = await person("Administrator");
    const r = await useCase.getReport({ actingUserId: a.userId, reportId: "tender-timelines" });
    expect(val(r, "Average days created to published")).toBe(2);
    expect(val(r, "Average bidding window (days)")).toBe(20);
    expect(r.rows[1]).toMatchObject({ daysToPublish: null, windowDays: null });
  });
  it("tender competition flags single-bid tenders and all-withdrawn tenders as indicators", async () => {
    const a = await person("Administrator");
    const r = await useCase.getReport({ actingUserId: a.userId, reportId: "tender-competition" });
    expect(val(r, "Single-bid tenders (indicator)")).toBe(1);
    expect(val(r, "Tenders where every bid was withdrawn")).toBe(1);
    expect(val(r, "Average active bids per tender")).toBe(1.3);
    expect(r.rows.map((x) => x.indicator)).toEqual(["Single bid", "", "No active bid"]);
  });
  it("contract delivery separates on-time, late and overdue and never predicts", async () => {
    const a = await person("Administrator");
    const r = await useCase.getReport({ actingUserId: a.userId, reportId: "contract-delivery" });
    expect(r.rows).toEqual([{ month: "2030-01", due: 2, onTime: 1, late: 1, overdue: 0 }, { month: "2030-02", due: 1, onTime: 0, late: 0, overdue: 1 }]);
    expect(val(r, "Share of completed milestones that were late (%)")).toBe(50);
    expect(val(r, "Contracts past end date, not Completed (indicator)")).toBe(1);
  });
  it("suppliers and committee members cannot run them; brokers can", async () => {
    const s = await person("Supplier"); const c = await person("Evaluation Committee"); const b = await person("Procurement Broker");
    for (const id of ["tender-timelines", "tender-competition", "contract-delivery"]) expect(await code(() => useCase.getReport({ actingUserId: s.userId, reportId: id }))).toBe("REPORT_NOT_FOUND");
    expect(await code(() => useCase.getReport({ actingUserId: c.userId, reportId: "contract-delivery" }))).toBe("REPORT_NOT_FOUND");
    expect(await code(() => useCase.getReport({ actingUserId: b.userId, reportId: "contract-delivery" }))).toBe("OK");
  });
});
