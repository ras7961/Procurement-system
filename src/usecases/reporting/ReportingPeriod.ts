import { InvalidReportRequestException } from "@/entities/exceptions";
import type { DateRange, Granularity } from "@/interfaces/repositories/AnalyticsRepositoryInterface";

/**
 * The reporting period. The caller names CALENDAR DAYS (`from`, `to`, both inclusive, `YYYY-MM-DD`) and an IANA time zone. They are
 * converted to a half-open instant range [start of `from` in the zone, start of the day AFTER `to` in the zone), so a record created at
 * 23:30 local time on the last day is inside, and one at 00:00 the next day is outside, whatever the server's own zone is.
 * No dates = all time. Only `to` = from the beginning. Only `from` = up to and including today (in the zone).
 */
export const MAX_PERIOD_DAYS = 1830; // five years
const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ResolvedPeriod {
  range: DateRange;
  fromDate: string | null;
  toDate: string | null;
  timeZone: string;
  granularity: Granularity;
}

export function validateTimeZone(value: unknown): string {
  if (value === undefined || value === null || value === "") return "UTC";
  if (typeof value !== "string" || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(value)) throw new InvalidReportRequestException(["timeZone is not a valid IANA time zone"]);
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }); } catch { throw new InvalidReportRequestException(["timeZone is not a valid IANA time zone"]); }
  return value;
}

function parseDay(value: string, field: string): { y: number; m: number; d: number } {
  const match = DATE.exec(value);
  if (match === null) throw new InvalidReportRequestException([`${field} must be a date written YYYY-MM-DD`]);
  const y = Number(match[1]); const m = Number(match[2]); const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d || y < 2000 || y > 2100) throw new InvalidReportRequestException([`${field} is not a real calendar date`]);
  return { y, m, d };
}

/** Offset (ms) of `zone` from UTC at `instant`. */
function offsetAt(instant: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(instant));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(instant / 1000) * 1000;
}

/** The instant at which the local calendar day y-m-d begins in `zone` (handles daylight-saving changes). */
export function startOfLocalDay(y: number, m: number, d: number, zone: string): Date {
  const guess = Date.UTC(y, m - 1, d);
  let instant = guess - offsetAt(guess, zone);
  const corrected = guess - offsetAt(instant, zone);
  if (corrected !== instant) instant = corrected;
  return new Date(instant);
}

const pad = (n: number) => String(n).padStart(2, "0");
/** `YYYY-MM-DD` of an instant as seen in `zone`. */
export function localDay(instant: Date, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const n = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${n("year")}-${n("month")}-${n("day")}`;
}
function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** The bucket label an instant falls into: day `YYYY-MM-DD`, week = its Monday `YYYY-MM-DD`, month `YYYY-MM`. Matches the database's bucketing. */
export function bucketKey(instant: Date, granularity: Granularity, zone: string): string {
  const day = localDay(instant, zone);
  if (granularity === "day") return day;
  if (granularity === "month") return day.slice(0, 7);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(day, -weekday);
}

/** Every bucket label from `from` to `to` (exclusive), in order, so charts show empty periods as zero. */
export function bucketKeysBetween(from: Date, to: Date, granularity: Granularity, zone: string): string[] {
  const keys: string[] = [];
  for (let t = from.getTime(); t < to.getTime(); t += DAY_MS / 4) {
    const key = bucketKey(new Date(t), granularity, zone);
    if (keys[keys.length - 1] !== key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

export function resolvePeriod(input: { from?: unknown; to?: unknown; timeZone?: unknown }, now: Date): ResolvedPeriod {
  const timeZone = validateTimeZone(input.timeZone);
  const text = (v: unknown, f: string) => { if (v === undefined || v === null || v === "") return null; if (typeof v !== "string") throw new InvalidReportRequestException([`${f} must be a date written YYYY-MM-DD`]); return v; };
  let fromText = text(input.from, "from");
  let toText = text(input.to, "to");
  if (fromText !== null && toText === null) toText = localDay(now, timeZone);
  if (fromText === null && toText === null) return { range: { from: null, to: null }, fromDate: null, toDate: null, timeZone, granularity: "month" };
  let from: Date | null = null;
  if (fromText !== null) { const f = parseDay(fromText, "from"); from = startOfLocalDay(f.y, f.m, f.d, timeZone); fromText = `${f.y}-${pad(f.m)}-${pad(f.d)}`; }
  const t = parseDay(toText as string, "to");
  const nextDay = addDays(`${t.y}-${pad(t.m)}-${pad(t.d)}`, 1).split("-").map(Number) as [number, number, number];
  const to = startOfLocalDay(nextDay[0], nextDay[1], nextDay[2], timeZone);
  toText = `${t.y}-${pad(t.m)}-${pad(t.d)}`;
  if (from !== null && from.getTime() >= to.getTime()) throw new InvalidReportRequestException(["from must not be after to"]);
  const days = from === null ? null : Math.round((to.getTime() - from.getTime()) / DAY_MS);
  if (days !== null && days > MAX_PERIOD_DAYS) throw new InvalidReportRequestException([`the period may be at most ${MAX_PERIOD_DAYS} days`]);
  const granularity: Granularity = days === null ? "month" : days <= 62 ? "day" : days <= 400 ? "week" : "month";
  return { range: { from, to }, fromDate: fromText, toDate: toText, timeZone, granularity };
}
