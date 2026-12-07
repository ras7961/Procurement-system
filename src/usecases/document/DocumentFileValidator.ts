import { DocumentRejectedException } from "@/entities/exceptions";
import { DOCUMENT_FILENAME_MAX } from "@/entities/ProcurementDocument";
import { inspectZipPackage, zipEntryNames } from "./ZipPackageInspector";

export { zipEntryNames };

/**
 * Stage 8 upload validation (pure, no I/O). A conservative allowlist: pdf, docx, xlsx, csv, jpg/jpeg, png.
 * The browser's MIME type and the file extension are only CHECKED, never trusted: the stored MIME type comes from the file's CONTENT.
 *  1. empty files and files over the size limit are refused;
 *  2. the filename is normalized for display (no path, controls, bidi marks; length-limited) and its extension must be allowed;
 *     any executable/script-like extension anywhere in the name ("report.exe.pdf") is refused;
 *  3. a declared MIME type (if any) must be one the extension accepts;
 *  4. the content signature must match the extension: %PDF-, JPEG FFD8FF, the PNG signature, a ZIP package for docx/xlsx whose
 *     directory names the right parts ([Content_Types].xml + word/ or xl/) and holds no macro project; CSV must be valid UTF-8 text
 *     with no NUL/control characters.
 * NOT done: malware scanning, archive extraction, deep parsing of Office/PDF structure. Passing this check does not mean a file is safe.
 */
export const DEFAULT_MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

type Format = { mime: string; aliases: readonly string[]; check: (b: Uint8Array) => boolean | Promise<boolean> };

const startsWith = (b: Uint8Array, sig: readonly number[]) => b.length >= sig.length && sig.every((v, i) => b[i] === v);

const OFFICE_ROOTS = ["word/", "xl/", "ppt/"] as const;
async function isOfficePackage(bytes: Uint8Array, rootFolder: "word/" | "xl/"): Promise<boolean> {
  const entries = await inspectZipPackage(bytes);
  if (entries === null) return false;
  const names = entries.map((e) => e.name);
  if (names.some((n) => /vbaproject\.bin$/i.test(n) || /\.(exe|dll|bat|cmd|js|vbs|ps1|sh|com|scr|msi)$/i.test(n))) return false; // macros / executables
  const roots = OFFICE_ROOTS.filter((root) => names.some((n) => n.toLowerCase().startsWith(root)));
  if (roots.length !== 1 || roots[0] !== rootFolder) return false; // exactly one kind of document, and the right one
  return names.includes("[Content_Types].xml");
}

function isCsvText(bytes: Uint8Array): boolean {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return false; }
   
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text.replace(/^﻿/, ""));
}

const FORMATS: Readonly<Record<string, Format>> = {
  pdf: { mime: "application/pdf", aliases: ["application/pdf", "application/x-pdf"], check: (b) => startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d]) },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", aliases: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"], check: (b) => isOfficePackage(b, "word/") },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", aliases: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], check: (b) => isOfficePackage(b, "xl/") },
  csv: { mime: "text/csv", aliases: ["text/csv", "application/csv", "text/plain", "application/vnd.ms-excel"], check: isCsvText },
  jpg: { mime: "image/jpeg", aliases: ["image/jpeg", "image/jpg"], check: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  jpeg: { mime: "image/jpeg", aliases: ["image/jpeg", "image/jpg"], check: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  png: { mime: "image/png", aliases: ["image/png"], check: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
};
export const ALLOWED_DOCUMENT_EXTENSIONS = Object.keys(FORMATS);

const DANGEROUS_SEGMENT = /^(exe|dll|bat|cmd|com|scr|msi|js|mjs|vbs|ps1|sh|jar|php|asp|aspx|html|htm|svg|zip|rar|7z|tar|gz|docm|xlsm|lnk|app|apk)$/i;

/** Display name: base name only, no controls/bidi/separators, whitespace collapsed, length-limited. Throws FILENAME_INVALID. */
export function normalizeFilename(raw: unknown): { displayName: string; extension: string } {
  const bad = () => new DocumentRejectedException("FILENAME_INVALID", "The file name is not valid.", 400);
  if (typeof raw !== "string") throw bad();
   
  let name = raw.normalize("NFC").replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩​-‏﻿]/g, "");
  name = name.split(/[\\/]/).pop() ?? "";
  name = name.replace(/[<>:"|?*;&`$%]/g, "_").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (name === "" || name.length > DOCUMENT_FILENAME_MAX) throw bad();
  const parts = name.split(".");
  if (parts.length < 2) throw bad();
  const extension = parts[parts.length - 1]!.toLowerCase();
  if (parts.slice(1, -1).some((segment) => DANGEROUS_SEGMENT.test(segment))) throw bad();
  if (!(extension in FORMATS)) throw new DocumentRejectedException("FILE_TYPE_NOT_ALLOWED", `This file type is not allowed. Allowed: ${ALLOWED_DOCUMENT_EXTENSIONS.join(", ")}.`, 415);
  return { displayName: name, extension };
}

export interface ValidatedFile { displayName: string; mimeType: string; sizeBytes: number; sha256: string }

/** SHA-256 as lowercase hex, using the platform Web Crypto (no Node import in this layer). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function validateUpload(input: { filename: unknown; declaredMimeType: string | null; bytes: Uint8Array; maxBytes: number }): Promise<ValidatedFile> {
  const { displayName, extension } = normalizeFilename(input.filename);
  const format = FORMATS[extension]!;
  if (input.bytes.length === 0) throw new DocumentRejectedException("FILE_EMPTY", "The file is empty.", 400);
  if (input.bytes.length > input.maxBytes) throw new DocumentRejectedException("FILE_TOO_LARGE", `The file is larger than the allowed ${Math.floor(input.maxBytes / (1024 * 1024))} MB.`, 413);
  const declared = (input.declaredMimeType ?? "").split(";")[0]!.trim().toLowerCase();
  if (declared !== "" && declared !== "application/octet-stream" && !format.aliases.includes(declared)) {
    throw new DocumentRejectedException("FILE_CONTENT_MISMATCH", "The declared file type does not match the file name.", 415);
  }
  if (!(await format.check(input.bytes))) throw new DocumentRejectedException("FILE_CONTENT_MISMATCH", "The file content does not match its file type, or the file is malformed.", 422);
  return { displayName, mimeType: format.mime, sizeBytes: input.bytes.length, sha256: await sha256Hex(input.bytes) };
}
