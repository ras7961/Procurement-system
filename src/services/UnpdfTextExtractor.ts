import type { PdfTextExtractorInterface } from "@/interfaces/services/PdfTextExtractorInterface";

/**
 * ADAPTER (Stage 17): PDF text through `unpdf` (a serverless build of Mozilla's pdf.js). The file is untrusted input, so the work is bounded:
 * at most MAX_BYTES, MAX_PAGES pages and TIME_LIMIT_MS; anything else returns null. Scanned PDFs (images only) have no text and also return null.
 */
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 40;
const TIME_LIMIT_MS = 15_000;

export class UnpdfTextExtractor implements PdfTextExtractorInterface {
  async extractText(bytes: Uint8Array, maxChars: number): Promise<string | null> {
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = (async () => {
        const { getDocumentProxy } = await import("unpdf");
        const pdf = await getDocumentProxy(new Uint8Array(bytes));
        try {
          let out = "";
          const pages = Math.min(pdf.numPages, MAX_PAGES);
          for (let n = 1; n <= pages && out.length < maxChars; n += 1) {
            const page = await pdf.getPage(n);
            const content = await page.getTextContent();
            out += `${content.items.map((i) => ("str" in i ? i.str : "")).join(" ")}\n`;
          }
          const text = out.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
          return text === "" ? null : text.slice(0, maxChars);
        } finally {
          await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
        }
      })();
      const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), TIME_LIMIT_MS); });
      return await Promise.race([work, timeout]);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
