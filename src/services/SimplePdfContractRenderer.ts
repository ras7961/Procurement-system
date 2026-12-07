import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFFont, type PDFPage } from "pdf-lib";
import type { ContractDocumentModel, ContractPdfRendererInterface } from "@/interfaces/services/ContractPdfRendererInterface";

/**
 * ADAPTER (Stage 17): draws the contract as an A4 PDF with embedded Noto Sans Ethiopic fonts (SIL Open Font License, see fonts/OFL-LICENSE.txt),
 * so Amharic/Ge'ez text prints correctly next to Latin text. Latin text uses the font's Latin subset, Ge'ez script its Ethiopic subset.
 * A character that neither subset contains prints as "?". Fonts are read from src/services/fonts relative to the working directory.
 */
const PAGE = { w: 595.28, h: 841.89, margin: 56 };
const SIZE = 10.5;
const LEAD = 15;

const isGeez = (cp: number) => (cp >= 0x1200 && cp <= 0x139f) || (cp >= 0x2d80 && cp <= 0x2ddf) || (cp >= 0xab00 && cp <= 0xab2f);

/** Typographic punctuation is folded to what the Latin subset has; control characters become spaces. */
export function normalizeText(text: string): string {
  const fold: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "...", "•": "-", "\t": "    " };
  let out = "";
  for (const ch of text) out += fold[ch] ?? ((ch.codePointAt(0)! < 32) ? " " : ch);
  return out;
}

interface FontSet { latin: PDFFont; geez: PDFFont }
interface Run { text: string; font: PDFFont }
type Faces = { regular: FontSet; bold: FontSet };

const FONT_FILES = { latin400: "NotoSansEthiopic-latin-400.woff", latin700: "NotoSansEthiopic-latin-700.woff", geez400: "NotoSansEthiopic-ethiopic-400.woff", geez700: "NotoSansEthiopic-ethiopic-700.woff" };
const fontBytes = new Map<string, Promise<Uint8Array>>();
const loadFont = (file: string) => { let p = fontBytes.get(file); if (!p) { p = readFile(path.join(process.cwd(), "src/services/fonts", file)).then((b) => new Uint8Array(b)); fontBytes.set(file, p); } return p; };

async function embed(pdf: PDFDocument): Promise<Faces> {
  pdf.registerFontkit(fontkit);
  const get = async (f: string) => pdf.embedFont(await loadFont(f), { subset: true });
  return { regular: { latin: await get(FONT_FILES.latin400), geez: await get(FONT_FILES.geez400) }, bold: { latin: await get(FONT_FILES.latin700), geez: await get(FONT_FILES.geez700) } };
}

/** Splits text into runs, each in the font that has its characters. Unknown characters become "?". */
export function toRuns(text: string, set: FontSet): Run[] {
  const latinSet = new Set(set.latin.getCharacterSet());
  const geezSet = new Set(set.geez.getCharacterSet());
  const runs: Run[] = [];
  for (const ch of normalizeText(text)) {
    const cp = ch.codePointAt(0)!;
    let font: PDFFont; let c = ch;
    if (isGeez(cp) && geezSet.has(cp)) font = set.geez;
    else if (latinSet.has(cp)) font = set.latin;
    else { c = "?"; font = set.latin; }
    const last = runs[runs.length - 1];
    if (last && last.font === font) last.text += c; else runs.push({ text: c, font });
  }
  return runs;
}
const runsWidth = (runs: Run[], size: number) => runs.reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0);

/** Greedy word wrap by real glyph widths; an over-long word is broken. Returns lines as runs. */
export function wrapRuns(text: string, maxWidth: number, size: number, set: FontSet): Run[][] {
  if (normalizeText(text).trim() === "") return [[]];
  const lines: Run[][] = [];
  let line: Run[] = [];
  const append = (to: Run[], runs: Run[]) => { for (const r of runs) { const l = to[to.length - 1]; if (l && l.font === r.font) to[to.length - 1] = { text: l.text + r.text, font: l.font }; else to.push({ ...r }); } };
  for (const word of normalizeText(text).split(/ +/)) {
    let rest = word;
    let runs = toRuns(rest, set);
    while (runsWidth(runs, size) > maxWidth) { // break a single over-long word, piece by piece
      const chars = [...rest]; let cut = chars.length;
      while (cut > 1 && runsWidth(toRuns(chars.slice(0, cut).join(""), set), size) > maxWidth) cut -= 1;
      if (line.length) { lines.push(line); line = []; }
      lines.push(toRuns(chars.slice(0, cut).join(""), set));
      rest = chars.slice(cut).join("");
      runs = toRuns(rest, set);
    }
    if (runs.length === 0) continue;
    if (line.length === 0) { append(line, runs); continue; }
    const space = toRuns(" ", set);
    if (runsWidth([...line, ...space, ...runs], size) <= maxWidth) { append(line, space); append(line, runs); }
    else { lines.push(line); line = []; append(line, runs); }
  }
  if (line.length) lines.push(line);
  return lines;
}

interface Op { runs: Run[]; size: number; bold: boolean; gap: number; y?: number }

export class SimplePdfContractRenderer implements ContractPdfRendererInterface {
  async render(doc: ContractDocumentModel): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    pdf.setTitle(normalizeText(doc.title).slice(0, 200));
    pdf.setProducer("Procurement System");
    const faces = await embed(pdf);
    const usable = PAGE.w - PAGE.margin * 2;
    const ops: Op[] = [];
    const add = (text: string, size: number, bold: boolean, gap = 0) => {
      for (const runs of wrapRuns(text, usable, size, bold ? faces.bold : faces.regular)) ops.push({ runs, size, bold, gap: ops.length === 0 ? 0 : gap });
    };
    add("CONTRACT", 11, true);
    for (const runs of wrapRuns(doc.title, usable, 18, faces.bold)) ops.push({ runs, size: 18, bold: true, gap: 6 });
    add(`Reference: ${doc.reference}`, SIZE, false, 6);
    add(`Status: ${doc.status}${doc.status === "Draft" ? " (DRAFT, not yet in force)" : ""}`, SIZE, false, 2);
    for (const s of doc.sections) {
      add(s.heading, 13, true, 20);
      for (const p of s.paragraphs) add(p, SIZE, false, p === "" ? 4 : 5);
    }
    add("Signatures", 13, true, 28);
    for (const who of doc.signatories) { add(who, SIZE, false, 30); add("Name: ____________________________   Signature: ____________________________   Date: ______________", 9, false, 18); }

    const pages: Op[][] = [[]];
    let y = PAGE.h - PAGE.margin;
    for (const op of ops) {
      const step = op.size + (op.size > SIZE ? 4 : LEAD - SIZE);
      if (y - (step + op.gap) < PAGE.margin + 20 && pages[pages.length - 1]!.length > 0) { pages.push([]); y = PAGE.h - PAGE.margin; op.gap = 0; }
      y -= step + op.gap;
      op.y = y;
      pages[pages.length - 1]!.push(op);
    }
    pages.forEach((ops, n) => {
      const page: PDFPage = pdf.addPage([PAGE.w, PAGE.h]);
      for (const op of ops) {
        let x = PAGE.margin;
        for (const r of op.runs) { page.drawText(r.text, { x, y: op.y!, size: op.size, font: r.font }); x += r.font.widthOfTextAtSize(r.text, op.size); }
      }
      page.drawText(`Page ${n + 1} of ${pages.length}`, { x: PAGE.w / 2 - 20, y: 30, size: 8, font: faces.regular.latin });
    });
    return pdf.save({ useObjectStreams: false });
  }
}
