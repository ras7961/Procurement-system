import { describe, expect, it } from "vitest";
import { Tender } from "@/entities/Tender";
import type { WorkflowEventRecorderInterface } from "@/interfaces/services/WorkflowEventRecorderInterface";
import { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { TenderManagementUseCase } from "@/usecases/tender/TenderManagementUseCase";
import { jobSettingsFrom, runJobsOnce } from "@/infrastructure/scheduling/InProcessJobs";
import { makeTender, TENDER_DEADLINE, TENDER_NOW } from "../support/fixtures";
import { InMemoryRoleRepository } from "../support/InMemoryRoleRepository";
import { InMemoryTenderRepository } from "../support/InMemoryTenderRepository";
import { InMemoryUserRepository } from "../support/InMemoryUserRepository";

const AFTER = new Date(TENDER_DEADLINE.getTime() + 1000);

async function world(now: Date) {
  const tenders = new InMemoryTenderRepository();
  const users = new InMemoryUserRepository();
  const roles = new InMemoryRoleRepository();
  const recorded: Array<{ type: string; actorUserId: string | null }> = [];
  const events: WorkflowEventRecorderInterface = {
    async record(e) {
      recorded.push({ type: e.type, actorUserId: e.actorUserId ?? null });
      return "recorded";
    },
  };
  const useCase = new TenderManagementUseCase(new AuthorizeUseCase(users, roles), tenders, users, roles, () => now, undefined, events);
  const add = async (t: Tender) => tenders.create(t);
  return { tenders, useCase, recorded, add };
}

describe("TenderManagementUseCase.closeExpiredTenders", () => {
  it("closes only Published tenders past their deadline, announces it, and is idempotent", async () => {
    const w = await world(AFTER);
    const due = makeTender();
    due.publish(TENDER_NOW);
    const open = makeTender({ submissionDeadline: new Date(AFTER.getTime() + 86_400_000) });
    open.publish(TENDER_NOW);
    const draft = makeTender();
    await w.add(due);
    await w.add(open);
    await w.add(draft);

    expect(await w.useCase.closeExpiredTenders()).toBe(1);
    expect((await w.tenders.findById(due.tenderId))!.status).toBe("Closed");
    expect((await w.tenders.findById(open.tenderId))!.status).toBe("Published");
    expect((await w.tenders.findById(draft.tenderId))!.status).toBe("Draft");
    expect(w.recorded).toEqual([{ type: "tender.closed", actorUserId: null }]);

    expect(await w.useCase.closeExpiredTenders()).toBe(0);
    expect(w.recorded).toHaveLength(1);
  });
});

describe("in-process jobs", () => {
  it("runJobsOnce closes tenders, runs notifications and never throws", async () => {
    let ran = 0;
    const ok = await runJobsOnce({
      tenderAutoCloser: { closeExpiredTenders: async () => 3 },
      notificationRunner: { run: async () => { ran += 1; return {} as never; } },
    } as never);
    expect(ok.closed).toBe(3);
    expect(ran).toBe(1);
    const bad = await runJobsOnce({
      tenderAutoCloser: { closeExpiredTenders: async () => { throw new Error("x"); } },
      notificationRunner: { run: async () => ({}) as never },
    } as never);
    expect(bad.failed.length).toBeGreaterThan(0);
  });

  it("jobSettingsFrom honours the switches and clamps the interval", () => {
    expect(jobSettingsFrom({ NODE_ENV: "development" } as never)).toEqual({ enabled: true, intervalMs: 60_000 });
    expect(jobSettingsFrom({ NODE_ENV: "test" } as never).enabled).toBe(false);
    expect(jobSettingsFrom({ IN_PROCESS_JOBS: "false" } as never).enabled).toBe(false);
    expect(jobSettingsFrom({ IN_PROCESS_JOBS_INTERVAL_SECONDS: "1" } as never).intervalMs).toBe(5_000);
    expect(jobSettingsFrom({ IN_PROCESS_JOBS_INTERVAL_SECONDS: "99999" } as never).intervalMs).toBe(3_600_000);
  });
});
