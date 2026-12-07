/** PORT (Stage 17): reads the text of a PDF so the AI can analyse a bid's attached PDF. Returns null when the PDF has no readable text (scanned image, encrypted, corrupt, too slow). Never throws. */
export interface PdfTextExtractorInterface {
  extractText(bytes: Uint8Array, maxChars: number): Promise<string | null>;
}
