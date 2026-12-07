/** Tiny, valid-by-signature sample files for the Stage 8 tests (the content is irrelevant; the validator checks signatures/structure). */
const enc = new TextEncoder();
const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const u16 = (n: number) => [n & 255, (n >>> 8) & 255];

/** A minimal ZIP (stored entries, no compression) with the given entry names. */
export function makeZip(names: string[]): Uint8Array {
  const parts: number[] = [];
  const central: number[] = [];
  for (const name of names) {
    const nameBytes = [...enc.encode(name)];
    const offset = parts.length;
    parts.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...u32(0), ...u16(nameBytes.length), ...u16(0), ...nameBytes);
    central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...u32(0), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...nameBytes);
  }
  const start = parts.length;
  const end = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(names.length), ...u16(names.length), ...u32(central.length), ...u32(start), ...u16(0)];
  return new Uint8Array([...parts, ...central, ...end]);
}
export const pdf = (text = "sample") => enc.encode(`%PDF-1.4\n% ${text}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
export const docx = () => makeZip(["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
export const xlsx = () => makeZip(["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml"]);
export const csv = (text = "item,qty\npens,10\n") => enc.encode(text);
export const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
export const jpg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
export const MIME = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv", png: "image/png", jpg: "image/jpeg" };

import { deflateRawSync } from "node:zlib";
export interface ZipEntrySpec {
  name: string;
  /** The real uncompressed content (default: a few bytes). */
  data?: Uint8Array;
  method?: 0 | 8;
  /** Lie in the central directory (to test that declared sizes are verified). */
  declaredUncompressed?: number;
  declaredCompressed?: number;
  flags?: number;
  /** Override the local header offset in the central directory. */
  localOffset?: number;
  /** Override the name stored in the LOCAL header (central/local mismatch). */
  localName?: string;
}
/** A ZIP built from real (deflated or stored) data, with knobs to make it malicious. */
export function makeZipEntries(entries: ZipEntrySpec[], options: { comment?: Uint8Array; trailing?: Uint8Array; cdSizeDelta?: number } = {}): Uint8Array {
  const out: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let outLength = 0;
  let centralLength = 0;
  const add = (list: Uint8Array[], ...chunks: Array<number[] | Uint8Array>) => { for (const c of chunks) { const u = c instanceof Uint8Array ? c : new Uint8Array(c); list.push(u); if (list === out) outLength += u.length; else centralLength += u.length; } };
  for (const e of entries) {
    const data = e.data ?? enc.encode("<x/>");
    const method = e.method ?? 8;
    const body = method === 8 ? new Uint8Array(deflateRawSync(data)) : data;
    const nameBytes = [...enc.encode(e.name)];
    const localNameBytes = [...enc.encode(e.localName ?? e.name)];
    const offset = outLength;
    add(out, [...u32(0x04034b50), ...u16(20), ...u16(e.flags ?? 0), ...u16(method), ...u16(0), ...u16(0), ...u32(0), ...u32(body.length), ...u32(data.length), ...u16(localNameBytes.length), ...u16(0), ...localNameBytes], body);
    add(central, [...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(e.flags ?? 0), ...u16(method), ...u16(0), ...u16(0), ...u32(0), ...u32(e.declaredCompressed ?? body.length), ...u32(e.declaredUncompressed ?? data.length), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(e.localOffset ?? offset), ...nameBytes]);
  }
  const comment = options.comment ?? new Uint8Array(0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(centralLength + (options.cdSizeDelta ?? 0)), ...u32(outLength), ...u16(comment.length)]);
  const parts = [...out, ...central, end, comment, options.trailing ?? new Uint8Array(0)];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const result = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { result.set(p, at); at += p.length; }
  return result;
}
/** A well-formed DOCX-shaped package from real deflated entries. */
export const realDocx = (extra: ZipEntrySpec[] = []) => makeZipEntries([{ name: "[Content_Types].xml" }, { name: "_rels/.rels" }, { name: "word/document.xml" }, ...extra]);
export const realXlsx = (extra: ZipEntrySpec[] = []) => makeZipEntries([{ name: "[Content_Types].xml" }, { name: "_rels/.rels" }, { name: "xl/workbook.xml" }, ...extra]);
