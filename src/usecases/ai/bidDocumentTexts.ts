import type { DocumentRepositoryInterface } from "@/interfaces/repositories/DocumentRepositoryInterface";
import type { DocumentStorageInterface } from "@/interfaces/services/DocumentStorageInterface";
import type { PdfTextExtractorInterface } from "@/interfaces/services/PdfTextExtractorInterface";
import { readZipStructure } from "@/usecases/document/ZipPackageInspector";
import { MAX_SOURCE_CHARS } from "./analysisSources";

/**
 * Stage 16: the text of a bid's attached files, for the AI to READ. Only formats whose text can be read safely without a parsing library are
 * read: Word (.docx), Excel (.xlsx), CSV, and PDF (through the PdfTextExtractorInterface port). Images and scanned PDFs have no text the AI can
 * read; they are reported as "not read", so the reviewer knows the AI did not see them and must read them in person. The text is untrusted data: callers sanitize it and the AI is only ever asked to cite and summarise it.
 */
export interface BidDocumentText { filename: string; text: string | null }
export const MAX_DOCS_PER_BID = 5;
const MAX_INFLATED_BYTES = 2_000_000;

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  const reader = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_INFLATED_BYTES) { await reader.cancel(); return null; } // bounded work
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
export function docxXmlToText(xml: string): string {
  return xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<w:br\/>/g, "\n").replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|apos);/g, (m) => ENTITIES[m] ?? m).replace(/\n{3,}/g, "\n\n").trim();
}

const decode = (x: string) => x.replace(/&(amp|lt|gt|quot|apos);/g, (m) => ENTITIES[m] ?? m);
const MAX_SHEETS = 3;
const MAX_ROWS = 300;

/** Plain text of the first sheets of an .xlsx: one line per row, cells separated by " | ". Formulas are shown as their last stored value. */
export async function xlsxToText(bytes: Uint8Array): Promise<string | null> {
  const entries = readZipStructure(bytes);
  if (!entries) return null;
  const read = async (name: string) => {
    const e = entries.find((x) => x.name === name);
    if (!e || e.method !== 8) return null;
    const raw = await inflate(bytes.subarray(e.dataStart, e.dataEnd));
    return raw === null ? null : new TextDecoder("utf-8").decode(raw);
  };
  const sharedXml = await read("xl/sharedStrings.xml");
  const shared = sharedXml === null ? [] : [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => decode([...m[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const sheetNames = entries.map((e) => e.name).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort().slice(0, MAX_SHEETS);
  const out: string[] = [];
  for (const name of sheetNames) {
    const xml = await read(name);
    if (xml === null) continue;
    out.push(`[${name.replace("xl/worksheets/", "").replace(".xml", "")}]`);
    for (const row of [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].slice(0, MAX_ROWS)) {
      const cells = [...row[1]!.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
        const attrs = c[1]!; const body = c[2] ?? "";
        const type = /\bt="(\w+)"/.exec(attrs)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        if (type === "s") return shared[Number(v)] ?? "";
        if (type === "inlineStr") return decode([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
        return v === undefined ? "" : decode(v);
      });
      if (cells.some((c) => c !== "")) out.push(cells.join(" | "));
    }
  }
  return out.length === 0 ? null : out.join("\n");
}

async function extract(filename: string, bytes: Uint8Array, pdf?: PdfTextExtractorInterface): Promise<string | null> {
  const ext = filename.toLowerCase().split(".").pop();
  if (ext === "csv") return new TextDecoder("utf-8").decode(bytes.subarray(0, MAX_SOURCE_CHARS * 4)).trim();
  if (ext === "xlsx") return xlsxToText(bytes);
  if (ext === "pdf") return pdf ? pdf.extractText(bytes, MAX_SOURCE_CHARS) : null;
  if (ext === "docx") {
    const entries = readZipStructure(bytes);
    const main = entries?.find((e) => e.name === "word/document.xml");
    if (!main || main.method !== 8) return null;
    const raw = await inflate(bytes.subarray(main.dataStart, main.dataEnd));
    return raw === null ? null : docxXmlToText(new TextDecoder("utf-8").decode(raw));
  }
  return null;
}

/** The latest ACTIVE version of each file attached to the bid (at most MAX_DOCS_PER_BID), with its text when it can be read. Never throws. */
export async function readBidDocumentTexts(documents: DocumentRepositoryInterface, storage: DocumentStorageInterface, bidId: string, pdf?: PdfTextExtractorInterface): Promise<BidDocumentText[]> {
  try {
    const latest = new Map<string, ReturnType<(typeof documents)["findByEntity"]> extends Promise<(infer D)[]> ? D : never>();
    for (const d of await documents.findByEntity("bid", bidId)) latest.set(d.seriesId, d); // oldest first: the last one wins
    const out: BidDocumentText[] = [];
    for (const d of [...latest.values()].filter((x) => !x.isDeleted).slice(0, MAX_DOCS_PER_BID)) {
      const props = d.toProps();
      let text: string | null = null;
      try { const bytes = await storage.get(props.storageKey); text = bytes ? await extract(props.originalFilename, bytes, pdf) : null; } catch { text = null; }
      out.push({ filename: props.originalFilename, text: text !== null && text !== "" ? text : null });
    }
    return out;
  } catch {
    return [];
  }
}
