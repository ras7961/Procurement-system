import { describe, expect, it } from "vitest";
import { DocumentRejectedException } from "@/entities/exceptions";
import { parseDocumentStorageSettings } from "@/infrastructure/configuration/DocumentStorageConfiguration";
import { normalizeFilename, validateUpload, zipEntryNames } from "@/usecases/document/DocumentFileValidator";
import { csv, docx, jpg, makeZip, MIME, pdf, png, xlsx } from "../support/documentFiles";

// Pure functions: no MongoDB, no disk, no fakes needed.
const MAX = 1024 * 1024;
const check = (filename: string, bytes: Uint8Array, declared: string | null = null, maxBytes = MAX) => validateUpload({ filename, declaredMimeType: declared, bytes, maxBytes });
const code = async (run: () => Promise<unknown>) => { try { await run(); return null; } catch (e) { return e instanceof DocumentRejectedException ? e.code : `other:${String(e)}`; } };

describe("allowed types: the stored MIME type comes from the file, and a checksum is computed", () => {
  it.each([
    ["a.pdf", pdf(), MIME.pdf], ["a.docx", docx(), MIME.docx], ["a.xlsx", xlsx(), MIME.xlsx], ["a.csv", csv(), MIME.csv],
    ["a.png", png(), MIME.png], ["a.jpg", jpg(), MIME.jpg], ["a.JPEG", jpg(), MIME.jpg],
  ])("accepts %s", async (name, bytes, mime) => {
    const result = await check(name, bytes);
    expect(result.mimeType).toBe(mime);
    expect(result.sizeBytes).toBe(bytes.length);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it("sha256 is the real digest", async () => {
    expect((await check("a.csv", new TextEncoder().encode("abc"))).sha256).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("ignores the browser's MIME type for the stored value (an octet-stream or alias declaration is fine, a wrong one is not)", async () => {
    expect((await check("a.pdf", pdf(), "application/octet-stream")).mimeType).toBe(MIME.pdf);
    expect((await check("a.csv", csv(), "application/vnd.ms-excel")).mimeType).toBe("text/csv");
    expect((await check("a.pdf", pdf(), "application/pdf; charset=binary")).mimeType).toBe(MIME.pdf);
    expect(await code(() => check("a.pdf", pdf(), "image/png"))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.png", png(), "text/html"))).toBe("FILE_CONTENT_MISMATCH");
  });
});

describe("rejections", () => {
  it("empty file", async () => expect(await code(() => check("a.pdf", new Uint8Array(0)))).toBe("FILE_EMPTY"));
  it("too large (limit applies exactly)", async () => {
    expect(await code(() => check("a.csv", csv("x".repeat(101)), null, 100))).toBe("FILE_TOO_LARGE");
    expect(await code(() => check("a.csv", csv("x".repeat(100)), null, 100))).toBeNull();
  });
  it.each(["a.exe", "a.js", "a.sh", "a.zip", "a.html", "a.svg", "a.docm", "a.xlsm", "a.txt", "a.bin", "a.gif", "noextension", "a."])("extension %s is not allowed", async (name) => {
    expect(await code(() => check(name, pdf()))).toMatch(/FILE_TYPE_NOT_ALLOWED|FILENAME_INVALID/);
  });
  it("content must match the extension (executable, script or zip renamed to .pdf/.png/.docx)", async () => {
    expect(await code(() => check("a.pdf", new TextEncoder().encode("MZ\x90\x00 exe")))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.pdf", new TextEncoder().encode("<script>alert(1)</script>")))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.png", jpg()))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.jpg", png()))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.docx", xlsx()))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.xlsx", docx()))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.docx", pdf()))).toBe("FILE_CONTENT_MISMATCH");
  });
  it("malformed files: truncated zip package, zip with no content types, binary or invalid UTF-8 CSV", async () => {
    expect(await code(() => check("a.docx", docx().slice(0, 40)))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.docx", makeZip(["word/document.xml"])))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.csv", new Uint8Array([0x61, 0x00, 0x62])))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.csv", new Uint8Array([0xff, 0xfe, 0xfd])))).toBe("FILE_CONTENT_MISMATCH");
  });
  it("Office packages carrying a macro project or an executable part are refused", async () => {
    expect(await code(() => check("a.docx", makeZip(["[Content_Types].xml", "word/document.xml", "word/vbaProject.bin"])))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.xlsx", makeZip(["[Content_Types].xml", "xl/workbook.xml", "payload.exe"])))).toBe("FILE_CONTENT_MISMATCH");
    expect(await code(() => check("a.xlsx", makeZip(["[Content_Types].xml", "xl/workbook.xml", "../evil.xml"])))).toBe("FILE_CONTENT_MISMATCH");
  });
  it("zipEntryNames reads names without decompressing and returns null for non-zips", () => {
    expect(zipEntryNames(makeZip(["a", "b/c"]))).toEqual(["a", "b/c"]);
    expect(zipEntryNames(pdf())).toBeNull();
  });
});

describe("filename normalization (display only, never a path)", () => {
  it("keeps only the base name and strips path parts, controls and bidi overrides", () => {
    expect(normalizeFilename("../../etc/passwd.pdf").displayName).toBe("passwd.pdf");
    expect(normalizeFilename("C:\\Users\\me\\Tender Spec.PDF").displayName).toBe("Tender Spec.PDF");
    expect(normalizeFilename("re\u202Epdf.exe.pdf".replace("pdf.exe", "x")).displayName).not.toMatch(/[\u202a-\u202e]/);
    expect(normalizeFilename("a\u0000b\u0007c.pdf").displayName).toBe("abc.pdf");
    expect(normalizeFilename("  spaced   out  .csv ").displayName).toBe("spaced out .csv");
    expect(normalizeFilename("report<>:\"|?*.pdf").displayName).toBe("report_______.pdf");
  });
  it("refuses empty, over-long, hidden-only, non-string and executable-in-the-middle names", () => {
    for (const bad of ["", "   ", ".pdf", "x".repeat(200) + ".pdf", 42, null, undefined, "report.exe.pdf", "a.php.png", "..", "dir/"]) {
      expect(() => normalizeFilename(bad)).toThrow(DocumentRejectedException);
    }
  });
  it("lower-cases the extension used for the type check", () => expect(normalizeFilename("A.PNG").extension).toBe("png"));
});

describe("storage configuration (names only in problems)", () => {
  const cwd = "/srv/app";
  it("defaults to <cwd>/storage/documents and 10 MiB", () => {
    expect(parseDocumentStorageSettings({}, cwd)).toEqual({ ok: true, settings: { directory: "/srv/app/storage/documents", maxFileBytes: 10 * 1024 * 1024 } });
  });
  it("accepts an absolute directory and a size", () => {
    expect(parseDocumentStorageSettings({ DOCUMENT_STORAGE_DIR: "/var/lib/procurement-docs", DOCUMENT_MAX_FILE_BYTES: "2048" }, cwd)).toEqual({ ok: true, settings: { directory: "/var/lib/procurement-docs", maxFileBytes: 2048 } });
  });
  it.each([["relative/dir"], ["/srv/app/public/files"], ["/srv/app/src"], ["/srv/app/.next/x"]])("refuses %s", (dir) => {
    const r = parseDocumentStorageSettings({ DOCUMENT_STORAGE_DIR: dir }, cwd);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(dir);
  });
  it.each(["abc", "10", "99999999999", "1.5"])("refuses DOCUMENT_MAX_FILE_BYTES=%s", (v) => expect(parseDocumentStorageSettings({ DOCUMENT_MAX_FILE_BYTES: v }, cwd).ok).toBe(false));
});
