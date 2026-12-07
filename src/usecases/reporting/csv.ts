/**
 * CSV writing for reports (RFC 4180 quoting plus protection against spreadsheet formula injection).
 *  - Every text cell is quoted when it holds a comma, quote, CR or LF; quotes are doubled.
 *  - A text cell whose first non-space character is = + - @ (or a tab / carriage return) would be run as a formula by Excel/Sheets/Calc,
 *    so it is prefixed with an apostrophe. Real numbers and dates are written as such and are never prefixed.
 *  - Line endings are CRLF; a UTF-8 BOM is added so Excel reads non-Latin text correctly; an empty dataset still has its header row.
 */
export type CsvValue = string | number | boolean | Date | null | undefined;
export interface CsvColumn<R> { header: string; value: (row: R) => CsvValue }

const DANGEROUS_START = /^[\s]*[=+\-@\t\r]/;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  // Control characters other than tab/newline are dropped; a leading dangerous character is neutralised.
  let text = value.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  if (DANGEROUS_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv<R>(columns: CsvColumn<R>[], rows: R[], preamble: string[] = []): string {
  const lines = [...preamble.map((line) => csvCell(line)), columns.map((c) => csvCell(c.header)).join(","), ...rows.map((row) => columns.map((c) => csvCell(c.value(row))).join(","))];
  return `﻿${lines.join("\r\n")}\r\n`;
}
