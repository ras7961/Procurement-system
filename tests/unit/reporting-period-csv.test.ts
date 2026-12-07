import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "@/usecases/reporting/csv";
import { bucketKey, bucketKeysBetween, resolvePeriod, startOfLocalDay, validateTimeZone } from "@/usecases/reporting/ReportingPeriod";

// PURE tests: no database, no fakes.
const NOW = new Date("2030-03-01T12:00:00Z");
const bad = (input: Record<string, unknown>) => { try { resolvePeriod(input, NOW); return "OK"; } catch (e) { return (e as { code: string }).code; } };

describe("reporting period: calendar days in a named time zone", () => {
  it("no dates means all time; only `from` runs to today; only `to` starts at the beginning", () => {
    expect(resolvePeriod({}, NOW)).toMatchObject({ range: { from: null, to: null }, fromDate: null, granularity: "month" });
    const p = resolvePeriod({ from: "2030-02-01" }, NOW);
    expect(p.toDate).toBe("2030-03-01");
    expect(p.range.to?.toISOString()).toBe("2030-03-02T00:00:00.000Z");
    expect(resolvePeriod({ to: "2030-02-01" }, NOW).range.from).toBeNull();
  });
  it("converts a local calendar day to instants: Addis Ababa is UTC+3 all year", () => {
    const p = resolvePeriod({ from: "2030-01-01", to: "2030-01-31", timeZone: "Africa/Addis_Ababa" }, NOW);
    expect(p.range.from?.toISOString()).toBe("2029-12-31T21:00:00.000Z");
    expect(p.range.to?.toISOString()).toBe("2030-01-31T21:00:00.000Z"); // end day is INCLUSIVE, instant range is half-open
  });
  it("follows daylight-saving changes (New York)", () => {
    expect(startOfLocalDay(2030, 3, 9, "America/New_York").toISOString()).toBe("2030-03-09T05:00:00.000Z"); // EST
    expect(startOfLocalDay(2030, 3, 11, "America/New_York").toISOString()).toBe("2030-03-11T04:00:00.000Z"); // EDT (clocks changed on the 10th)
    const p = resolvePeriod({ from: "2030-03-09", to: "2030-03-10", timeZone: "America/New_York" }, NOW);
    expect((p.range.to!.getTime() - p.range.from!.getTime()) / 3_600_000).toBe(47); // a 23-hour day inside the range
  });
  it("chooses day, week or month buckets from the length", () => {
    expect(resolvePeriod({ from: "2030-01-01", to: "2030-02-15" }, NOW).granularity).toBe("day");
    expect(resolvePeriod({ from: "2030-01-01", to: "2030-06-30" }, NOW).granularity).toBe("week");
    expect(resolvePeriod({ from: "2028-01-01", to: "2030-06-30" }, NOW).granularity).toBe("month");
  });
  it("buckets agree with the database: day, Monday-start week, month, in the zone", () => {
    const late = new Date("2030-01-31T21:30:00Z"); // 2030-02-01 00:30 in Addis Ababa
    expect(bucketKey(late, "day", "UTC")).toBe("2030-01-31");
    expect(bucketKey(late, "day", "Africa/Addis_Ababa")).toBe("2030-02-01");
    expect(bucketKey(late, "month", "Africa/Addis_Ababa")).toBe("2030-02");
    expect(bucketKey(new Date("2030-01-16T10:00:00Z"), "week", "UTC")).toBe("2030-01-14"); // a Wednesday -> its Monday
    expect(bucketKey(new Date("2030-01-14T00:00:00Z"), "week", "UTC")).toBe("2030-01-14");
    expect(bucketKey(new Date("2030-01-20T23:59:00Z"), "week", "UTC")).toBe("2030-01-14"); // Sunday belongs to the week of the Monday before
  });
  it("lists every bucket of a period, in order, once (also across a daylight-saving change)", () => {
    const p = resolvePeriod({ from: "2030-03-08", to: "2030-03-12", timeZone: "America/New_York" }, NOW);
    expect(bucketKeysBetween(p.range.from!, p.range.to!, "day", "America/New_York")).toEqual(["2030-03-08", "2030-03-09", "2030-03-10", "2030-03-11", "2030-03-12"]);
    const m = resolvePeriod({ from: "2029-11-15", to: "2030-02-10" }, NOW);
    expect(bucketKeysBetween(m.range.from!, m.range.to!, "month", "UTC")).toEqual(["2029-11", "2029-12", "2030-01", "2030-02"]);
  });
  it("rejects invalid input with INVALID_REPORT_REQUEST", () => {
    for (const input of [{ from: "2030-13-01" }, { from: "2030-02-30" }, { from: "30-01-2030" }, { from: "2030-1-1" }, { from: 20300101 }, { from: "1999-12-31" }, { to: "2101-01-01" }, { from: "2030-03-02", to: "2030-03-01" }, { from: "2020-01-01", to: "2030-01-01" }, { timeZone: "Mars/Base" }, { timeZone: "Europe/../x" }, { timeZone: 5 }, { timeZone: "x".repeat(80) }]) {
      expect(bad(input), JSON.stringify(input)).toBe("INVALID_REPORT_REQUEST");
    }
    expect(validateTimeZone(undefined)).toBe("UTC");
    expect(validateTimeZone("Africa/Addis_Ababa")).toBe("Africa/Addis_Ababa");
  });
  it("accepts a single day and the leap day", () => {
    expect(bad({ from: "2032-02-29", to: "2032-02-29" })).toBe("OK");
    expect(bad({ from: "2030-02-29", to: "2030-02-29" })).toBe("INVALID_REPORT_REQUEST");
  });
});

describe("CSV: escaping and spreadsheet-formula protection", () => {
  it("neutralises every formula starter, including after leading spaces, tabs and line breaks", () => {
    for (const evil of ["=1+1", "+1", "-1+2", "@SUM(A1)", "=HYPERLINK(\"http://x\")", "  =cmd", "\t=1", "\r=1", "=cmd|' /C calc'!A0"]) {
      const cell = csvCell(evil);
      expect(cell.replace(/^"/, "").startsWith("'"), JSON.stringify(evil)).toBe(true);
    }
  });
  it("leaves ordinary text, real numbers (also negative), dates and booleans untouched", () => {
    expect(csvCell("Office furniture")).toBe("Office furniture");
    expect(csvCell("a-b")).toBe("a-b");
    expect(csvCell(-5)).toBe("-5"); // a real number is not text and is never prefixed
    expect(csvCell(0.5)).toBe("0.5");
    expect(csvCell(new Date("2030-01-01T00:00:00Z"))).toBe("2030-01-01T00:00:00.000Z");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(new Date("nope"))).toBe("");
  });
  it("quotes commas, quotes and line breaks and doubles inner quotes", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("=A,B")).toBe('"\'=A,B"'); // both: neutralised and quoted
  });
  it("drops control characters", () => {
    expect(csvCell("a\u0000b\u0007c")).toBe("abc");
  });
  it("writes a BOM, CRLF lines, a preamble and always the header, even without rows", () => {
    const columns = [{ header: "Name", value: (r: { n: string }) => r.n }, { header: "Total", value: (r: { n: string }) => r.n.length }];
    expect(toCsv(columns, [])).toBe("﻿Name,Total\r\n");
    expect(toCsv(columns, [{ n: "=x" }], ["Report, 2030"])).toBe("﻿\"Report, 2030\"\r\nName,Total\r\n'=x,2\r\n");
  });
  it("neutralises formula-like HEADERS and preamble lines too", () => {
    expect(toCsv([{ header: "=evil", value: () => 1 }], [], ["@title"])).toBe("﻿'@title\r\n'=evil\r\n");
  });
});
