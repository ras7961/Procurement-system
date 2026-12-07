# Stage 17: AI reads PDF and Excel attachments; contract PDF prints Amharic

Branch `stage-17-pdf-ai-and-amharic` (from Stage 16). Nothing pushed; `main` untouched. This records what was actually built and tested.

## 1. AI reads PDF and Excel bid attachments
- **Excel (.xlsx):** read without any library, using the existing zip reader: first 3 sheets, up to 300 rows each, one line per row (`cell | cell`), shared strings, inline strings and stored formula values.
- **PDF:** through a new port `PdfTextExtractorInterface` (interfaces/services) with the adapter `UnpdfTextExtractor` (services), built on the `unpdf` library (a serverless build of pdf.js). The file is untrusted, so the work is bounded: at most 10 MB, 40 pages, 15 s; anything else returns "no text". Scanned PDFs and images have no text and are still reported to the reviewer as "NOT read by the AI; a person must read it". There is no OCR.
- Together with Stage 16 the AI now reads: `.docx`, `.xlsx`, `.csv`, `.pdf`. Not read: images and scanned PDFs.
- Unchanged safety rules: the text is passed to the model as untrusted, sanitised, length-limited sources; the AI cannot score, rank or award; only the latest active version of at most 5 files per bid is read; only data the requesting reviewer may already analyse.

## 2. Contract PDF prints Amharic
- The hand-written PDF writer was replaced by `pdf-lib` + `@pdf-lib/fontkit` with embedded **Noto Sans Ethiopic** (SIL Open Font License; the Latin and Ethiopic subsets, regular and bold, are in `src/services/fonts/` with `OFL-LICENSE.txt`). Latin text uses the Latin subset and Ge'ez script the Ethiopic subset, mixed freely in a line. A character in neither (for example Chinese) still prints as `?`.
- `ContractPdfRendererInterface.render` is now asynchronous (`Promise<Uint8Array>`).
- Fonts are read from `src/services/fonts` relative to the server's working directory, so the server must run from the project root (as `npm start` / `npm run demo:dev` do).
- Also fixed: the Draft status line no longer reads "Draft - DRAFT".

## New dependencies (you asked for these two features)
`pdf-lib`, `@pdf-lib/fontkit`, `unpdf`. Fonts are vendored files, not a runtime dependency.

## Tests actually run
- Unit: `contract-pdf` (7 tests; the PDF is generated and its text read back with pdf.js, including Amharic, Latin mixed, `?` for unknown characters, long-word wrapping), `ai-bid-documents` (8 tests: xlsx text, a real generated PDF read back with Latin and Amharic text, no-extractor, corrupt/empty/oversize PDF returns null).
- A test caught an infinite loop in my first version of the long-word wrapping; fixed before commit.
- Visual check: a rendered Amharic page rasterized and looked at, `pdftotext` read the Amharic back, `pdffonts` shows the fonts embedded.
- Architecture, repository-interface and document guard tests pass; `tsc`, `eslint`, `next build` clean (same two Turbopack "dynamic filesystem access" warnings as before).
- Browser (real Chromium, seeded demo DB, real local MongoDB): the contract download test now also reads text back out of the PDF the server returned; passed together with the attach-file test.
- Full unit run against real local MongoDB: 124 files, 2554 passed, 3 skipped.
- **Not tested:** the real llama-server; the AI analysing an actual PDF/xlsx through the real model (only the text extraction feeding it is tested); an Amharic contract created through the browser UI (Amharic was tested at renderer level, and the server-served PDF was tested with Latin seed data); opening the PDF in Word/Acrobat.
