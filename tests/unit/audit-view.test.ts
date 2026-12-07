import { describe, expect, it } from "vitest";
import { actorLabel, detailsLabel, EMPTY_FILTERS, filterProblem, toParams } from "@/presentation/audit/auditView";

describe("audit view helpers", () => {
  it("builds query params, dropping empty filters and widening dates to whole days", () => {
    expect(toParams(EMPTY_FILTERS)).toEqual({});
    const p = toParams({ ...EMPTY_FILTERS, action: " tender.publish ", outcome: "Denied", from: "2026-01-02", to: "2026-01-03" });
    expect(p.action).toBe("tender.publish");
    expect(p.outcome).toBe("Denied");
    expect(new Date(p.from!) < new Date(p.to!)).toBe(true);
    expect(new Date(p.to!).getTime() - new Date(p.from!).getTime()).toBeGreaterThan(24 * 3600 * 1000);
  });
  it("flags unusable filters", () => {
    expect(filterProblem(EMPTY_FILTERS)).toBeNull();
    expect(filterProblem({ ...EMPTY_FILTERS, action: "Bad Action" })).not.toBeNull();
    expect(filterProblem({ ...EMPTY_FILTERS, from: "2026-02-01", to: "2026-01-01" })).not.toBeNull();
  });
  it("labels actors and details", () => {
    expect(actorLabel({ actorUserId: null, actorName: null, actorRole: null })).toBe("Not signed in");
    expect(actorLabel({ actorUserId: "u", actorName: "Ann", actorRole: "Supplier" })).toBe("Ann (Supplier)");
    expect(detailsLabel({ status: "Active", n: 2 })).toBe("status: Active, n: 2");
  });
});
