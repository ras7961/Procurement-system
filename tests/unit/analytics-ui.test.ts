import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadDashboard, loadReport, loadReportList } from "@/presentation/analytics/analyticsClient";
import { barWidths, exportHref, formatCell, periodProblem, periodQuery, presetPeriod, screenFromResponse, type DashboardData, type ReportData } from "@/presentation/analytics/analyticsView";
import { DashboardView } from "@/presentation/analytics/DashboardView";
import { ReportsView, type ReportsViewProps } from "@/presentation/analytics/ReportsView";

// Pure views rendered to static markup, the client against a fake fetch (no DOM tooling exists in this project and none was added).
const noop = () => undefined;
const filter = { value: { from: "2030-01-01", to: "2030-01-31" }, timeZone: "Africa/Addis_Ababa", problem: null, busy: false, onChange: noop, onPreset: noop, onApply: noop };
const data: DashboardData = {
  generatedAt: "2030-03-01T12:00:00.000Z", period: { from: "2030-01-01", to: "2030-01-31", timeZone: "Africa/Addis_Ababa", granularity: "day" }, viewer: { role: "Procurement Broker", scope: "your own tenders and contracts" },
  sections: ["tenders", "bids"], cards: [{ key: "totalTenders", label: "Total tenders", value: 4, basis: "period" }, { key: "activeContracts", label: "Active contracts", value: 1, basis: "current" }],
  tenders: { status: [{ label: "Draft", count: 1 }, { label: "Closed", count: 3 }], activity: [{ bucket: "2030-01-01", count: 0 }, { bucket: "2030-01-02", count: 4 }] },
  bids: { total: 0, status: [{ label: "Submitted", count: 0 }], compliance: [], trend: [], sealedTenders: 2 },
  definitions: [{ key: "totalTenders", text: "Tenders you may see that were created inside the period." }], notes: ["2 tender(s) are still open: their bids are sealed and are not counted."],
};
const view = (screen: Parameters<typeof DashboardView>[0]["screen"]) => renderToStaticMarkup(createElement(DashboardView, { screen, filter, onRetry: noop }));

describe("dashboard view", () => {
  it("loading, signed-out, forbidden and error states", () => {
    expect(view({ kind: "loading" })).toContain("Loading the dashboard");
    expect(view({ kind: "signed-out" })).toContain("sign in");
    expect(view({ kind: "forbidden" })).toContain("may not view");
    const err = view({ kind: "error", message: "The data could not be loaded. Please try again." });
    expect(err).toContain("role=\"alert\"");
    expect(err).toContain("Try again");
  });
  it("ready: cards with their basis, charts with text values, sealed-bid note, definitions, scope and period", () => {
    const out = view({ kind: "ready", data });
    expect(out).toContain("Total tenders");
    expect(out).toContain("in the period");
    expect(out).toContain("right now");
    expect(out).toContain("your own tenders and contracts");
    expect(out).toContain("sealed and are not counted");
    expect(out).toContain("How each figure is calculated");
    expect(out).toContain("Africa/Addis_Ababa");
    expect(out).toContain("No activity in this period."); // empty bid trend shows an empty state, not a blank chart
    expect(out).toContain("<table"); // the trend has a table with the exact numbers
    expect(out).toContain("aria-label");
  });
  it("sections the server did not send are not rendered (no empty contract or supplier panels for a Committee member)", () => {
    const out = view({ kind: "ready", data });
    for (const absent of ["Contract status", "Supplier activity", "Supplier performance", "Award status"]) expect(out).not.toContain(absent);
  });
  it("text from the server is escaped", () => {
    const evil = { ...data, tenders: { ...data.tenders!, status: [{ label: "<img src=x onerror=alert(1)>", count: 1 }] } };
    const out = view({ kind: "ready", data: evil });
    expect(out).not.toContain("<img src=x");
    expect(out).toContain("&lt;img");
  });
  it("a period problem disables Apply and is announced", () => {
    const out = renderToStaticMarkup(createElement(DashboardView, { screen: { kind: "loading" }, filter: { ...filter, problem: "The start date must not be after the end date." }, onRetry: noop }));
    expect(out).toContain("role=\"alert\"");
    expect(out).toMatch(/<button type="submit" disabled/);
  });
});

const report: ReportData = {
  reportId: "tender-summary", title: "Tender summary", description: "Each tender.", generatedAt: "2030-03-01T12:00:00.000Z", period: { from: "2030-01-01", to: "2030-01-31", timeZone: "UTC", granularity: "day", meaning: "tenders created in the period" },
  viewer: { role: "Administrator", scope: "all procurement records" }, summary: [{ label: "Tenders", value: 2 }], columns: [{ key: "title", header: "Title" }, { key: "budget", header: "Budget" }, { key: "created", header: "Created" }],
  rows: [{ title: "=cmd|' /C calc'!A0", budget: 1500.5, created: "2030-01-05T08:00:00.000Z" }], truncated: true, rowLimit: 5000, notes: [],
};
const reports = (over: Partial<ReportsViewProps>) => renderToStaticMarkup(createElement(ReportsView, { list: { kind: "ready", data: [{ reportId: "tender-summary", title: "Tender summary", description: "d", periodMeaning: "m" }] }, selected: "tender-summary", report: { kind: "ready", data: report }, filter, exportUrl: "/api/reports/tender-summary/export?from=2030-01-01", onSelect: noop, onRetry: noop, ...over }));
describe("reports view", () => {
  it("shows heading, period, timestamp, scope, summary, table, a CSV link and the truncation warning", () => {
    const out = reports({});
    expect(out).toContain("Tender summary");
    expect(out).toContain("Reporting period: 2030-01-01 to 2030-01-31");
    expect(out).toContain("all procurement records");
    expect(out).toContain("Download CSV");
    expect(out).toContain("Only the first 5,000 rows");
    expect(out).toContain("1,500.5");
    expect(out).toContain("2030-01-05");
    expect(out).toContain('scope="col"');
  });
  it("empty list, empty report, loading and error states", () => {
    expect(reports({ list: { kind: "ready", data: [] } })).toContain("No reports are available for your role.");
    expect(reports({ report: { kind: "ready", data: { ...report, rows: [], truncated: false } } })).toContain("No rows for this period and scope.");
    expect(reports({ report: { kind: "loading" } })).toContain("Loading the report");
    expect(reports({ report: { kind: "error", message: "boom" } })).toContain("boom");
    expect(reports({ list: { kind: "loading" } })).toContain("Loading reports");
    expect(reports({ selected: null, report: null })).toContain("Choose a report above.");
  });
  it("no CSV link before a report is ready", () => {
    expect(reports({ exportUrl: null, report: { kind: "loading" } })).not.toContain("Download CSV");
  });
});

describe("helpers", () => {
  it("response mapping", () => {
    const pick = (d: unknown) => (d as { ok?: boolean })?.ok ? "x" : null;
    expect(screenFromResponse(401, null, pick)).toEqual({ kind: "signed-out" });
    expect(screenFromResponse(403, null, pick)).toEqual({ kind: "forbidden" });
    expect(screenFromResponse(200, { success: true, data: { ok: true } }, pick)).toEqual({ kind: "ready", data: "x" });
    expect(screenFromResponse(400, { success: false, error: { message: "The report request is invalid: from must be a date." } }, pick)).toMatchObject({ kind: "error", message: expect.stringContaining("invalid") });
    expect(screenFromResponse(500, { success: false, error: { message: "stack trace here" } }, pick)).toEqual({ kind: "error", message: "The data could not be loaded. Please try again." });
    expect(screenFromResponse(200, { success: true, data: {} }, pick).kind).toBe("error"); // an unexpected shape never renders
  });
  it("period presets, validation and query strings", () => {
    const today = new Date(2030, 2, 1);
    expect(presetPeriod("30d", today)).toEqual({ from: "2030-01-31", to: "2030-03-01" });
    expect(presetPeriod("90d", today)).toEqual({ from: "2029-12-02", to: "2030-03-01" });
    expect(presetPeriod("year", today)).toEqual({ from: "2030-01-01", to: "2030-03-01" });
    expect(presetPeriod("all", today)).toEqual({ from: "", to: "" });
    expect(periodProblem({ from: "2030-02-01", to: "2030-01-01" })).toMatch(/must not be after/);
    expect(periodProblem({ from: "x", to: "" })).toMatch(/year-month-day/);
    expect(periodProblem({ from: "", to: "" })).toBeNull();
    expect(periodQuery({ from: "", to: "" }, "UTC")).toBe("timeZone=UTC");
    expect(periodQuery({ from: "2030-01-01", to: "2030-01-31" }, "Africa/Addis_Ababa")).toBe("from=2030-01-01&to=2030-01-31&timeZone=Africa%2FAddis_Ababa");
    expect(exportHref("tender-summary", { from: "", to: "" }, "UTC")).toBe("/api/reports/tender-summary/export?timeZone=UTC");
  });
  it("cell formatting and bar widths", () => {
    expect([formatCell(null), formatCell(true), formatCell(false), formatCell(1234.567), formatCell("plain")]).toEqual(["—", "Yes", "No", "1,234.57", "plain"]);
    expect(barWidths([0, 0])).toEqual([0, 0]);
    expect(barWidths([10, 5, 0, 1])).toEqual([100, 50, 0, 10]);
    expect(barWidths([1000, 1])[1]).toBe(2); // a tiny non-zero value stays visible
  });
});

describe("client against a fake fetch", () => {
  const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
  it("requests the right URLs with the period and the browser time zone; never names a user or scope", async () => {
    const urls: string[] = [];
    const spy = async (u: string) => { urls.push(u); return new Response(JSON.stringify({ success: true, data: { cards: [], reports: [], rows: [] } }), { status: 200 }); };
    await loadDashboard({ from: "2030-01-01", to: "2030-01-31" }, "Africa/Addis_Ababa", spy);
    await loadReportList(spy);
    await loadReport("tender-summary", { from: "", to: "" }, "UTC", spy);
    expect(urls).toEqual(["/api/dashboard?from=2030-01-01&to=2030-01-31&timeZone=Africa%2FAddis_Ababa", "/api/reports", "/api/reports/tender-summary?timeZone=UTC"]);
    expect(urls.join("")).not.toMatch(/user|role|scope|broker/i);
  });
  it("maps statuses and network failures to safe states", async () => {
    expect((await loadDashboard({ from: "", to: "" }, "UTC", respond(401, {}))).kind).toBe("signed-out");
    expect((await loadDashboard({ from: "", to: "" }, "UTC", respond(403, {}))).kind).toBe("forbidden");
    expect(await loadDashboard({ from: "", to: "" }, "UTC", async () => { throw new Error("offline"); })).toEqual({ kind: "error", message: "The data could not be loaded. Please try again." });
    expect((await loadReport("x", { from: "", to: "" }, "UTC", respond(404, { success: false, error: { message: "The report was not found." } }))).kind).toBe("error");
  });
});
