/**
 * Stage 8.1: defensive inspection of ZIP-based documents (DOCX / XLSX). Pure, no I/O, nothing is ever extracted to disk.
 *
 * Why: the first Stage 8 check only listed entry names. It accepted duplicate names, lies about sizes, encrypted or overlapping entries,
 * a decoy end-of-directory record and unbounded compression ratios. A package we store is later opened by other programs, so it must not
 * be able to confuse parsers or exhaust their resources.
 *
 * STRUCTURE (sync, cheap, bounded by the entry cap): one disk; an end record that is the very last thing in the file with NO comment; a
 * central directory that ends exactly where the end record begins; <= MAX_ENTRIES entries; unique names (case-insensitive); safe names
 * (no traversal, absolute paths, backslashes, drive letters, control characters); no encryption; methods stored(0)/deflate(8) only; no ZIP64;
 * every local header agrees with its central entry; data ranges lie inside the file and never overlap (overlap is how one small payload is
 * made to look like many large ones).
 * LIMITS (from the DECLARED sizes): per entry, in total, and a compression-ratio limit for large entries.
 * VERIFICATION (async): every deflated entry is inflated in memory through a counting sink and cancelled as soon as it passes its declared
 * size, so a package cannot lie about its size to slip under the limits. CPU and memory use are bounded by the declared caps.
 */
export const ZIP_LIMITS = {
  maxEntries: 2000,
  maxNameBytes: 255,
  maxEntryUncompressed: 100 * 1024 * 1024,
  maxTotalUncompressed: 200 * 1024 * 1024,
  /** Entries larger than this must also respect maxRatio (small entries cannot hurt anybody). */
  ratioFloorBytes: 1024 * 1024,
  maxRatio: 200,
} as const;

export interface ZipEntry { name: string; method: 0 | 8; compressedSize: number; uncompressedSize: number; dataStart: number; dataEnd: number }

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const UNSAFE_NAME_CHAR = /[\u0000-\u001f\u007f\\]/;

function safeName(name: string): boolean {
  return name.length > 0 && !UNSAFE_NAME_CHAR.test(name) && !name.startsWith("/") && !/^[A-Za-z]:/.test(name) && !name.split("/").some((segment) => segment === "..");
}

/** The structure of a well-formed, non-suspicious package, or null. Never throws. */
export function readZipStructure(bytes: Uint8Array): ZipEntry[] | null {
  try {
    const length = bytes.length;
    if (length < 22 + 30) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) !== SIG_LOCAL) return null;
    const endPosition = length - 22; // an end record WITHOUT a comment must be the very last 22 bytes
    if (view.getUint32(endPosition, true) !== SIG_END || view.getUint16(endPosition + 20, true) !== 0) return null;
    const total = view.getUint16(endPosition + 10, true);
    if (view.getUint16(endPosition + 4, true) !== 0 || view.getUint16(endPosition + 6, true) !== 0 || view.getUint16(endPosition + 8, true) !== total) return null;
    if (total < 1 || total > ZIP_LIMITS.maxEntries) return null;
    const directorySize = view.getUint32(endPosition + 12, true);
    const directoryOffset = view.getUint32(endPosition + 16, true);
    if (directoryOffset + directorySize !== endPosition) return null; // no gap, no hidden bytes, no second directory
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const entries: ZipEntry[] = [];
    const seen = new Set<string>();
    let position = directoryOffset;
    let declaredTotal = 0;
    for (let n = 0; n < total; n += 1) {
      if (position + 46 > endPosition || view.getUint32(position, true) !== SIG_CENTRAL) return null;
      const flags = view.getUint16(position + 8, true);
      const method = view.getUint16(position + 10, true);
      const compressedSize = view.getUint32(position + 20, true);
      const uncompressedSize = view.getUint32(position + 24, true);
      const nameLength = view.getUint16(position + 28, true);
      const extraLength = view.getUint16(position + 30, true);
      const commentLength = view.getUint16(position + 32, true);
      const diskStart = view.getUint16(position + 34, true);
      const localOffset = view.getUint32(position + 42, true);
      const next = position + 46 + nameLength + extraLength + commentLength;
      if (next > endPosition || nameLength < 1 || nameLength > ZIP_LIMITS.maxNameBytes || diskStart !== 0) return null;
      if ((flags & 0x1) !== 0 || (flags & 0x40) !== 0) return null; // encrypted
      if (method !== 0 && method !== 8) return null;
      if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) return null; // ZIP64
      if (method === 0 && compressedSize !== uncompressedSize) return null;
      if (uncompressedSize > ZIP_LIMITS.maxEntryUncompressed) return null;
      if (uncompressedSize > ZIP_LIMITS.ratioFloorBytes && uncompressedSize > compressedSize * ZIP_LIMITS.maxRatio) return null;
      declaredTotal += uncompressedSize;
      if (declaredTotal > ZIP_LIMITS.maxTotalUncompressed) return null;
      const nameBytes = bytes.subarray(position + 46, position + 46 + nameLength);
      let name: string;
      try { name = decoder.decode(nameBytes); } catch { return null; }
      const folded = name.toLowerCase();
      if (!safeName(name) || seen.has(folded)) return null;
      seen.add(folded);
      // the local header must agree with the central directory
      if (localOffset + 30 > directoryOffset || view.getUint32(localOffset, true) !== SIG_LOCAL) return null;
      if ((view.getUint16(localOffset + 6, true) & 0x1) !== 0) return null;
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      if (localNameLength !== nameLength || localOffset + 30 + localNameLength > directoryOffset) return null;
      const localName = bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength);
      for (let i = 0; i < nameLength; i += 1) if (localName[i] !== nameBytes[i]) return null;
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > directoryOffset) return null;
      entries.push({ name, method: method as 0 | 8, compressedSize, uncompressedSize, dataStart, dataEnd });
      position = next;
    }
    if (position !== endPosition) return null;
    const byPosition = [...entries].sort((a, b) => a.dataStart - b.dataStart);
    for (let i = 1; i < byPosition.length; i += 1) if (byPosition[i - 1]!.dataEnd > byPosition[i]!.dataStart - 30) return null; // overlapping entries
    return entries;
  } catch {
    return null;
  }
}

/** Inflates `data` in memory, counting bytes and stopping once `limit` is passed. null = not valid deflate data. */
async function inflatedLength(data: Uint8Array, limit: number): Promise<number | null> {
  if (typeof DecompressionStream === "undefined") return null; // fail closed: without the platform primitive we cannot verify
  const reader = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total;
      total += value.byteLength;
      if (total > limit) { await reader.cancel().catch(() => undefined); return total; }
    }
  } catch {
    return null;
  }
}

/** Confirms each deflated entry really inflates to exactly its declared size (bounded work, nothing stored). */
export async function verifyZipContents(bytes: Uint8Array, entries: readonly ZipEntry[]): Promise<boolean> {
  for (const entry of entries) {
    if (entry.method !== 8) continue;
    const actual = await inflatedLength(bytes.subarray(entry.dataStart, entry.dataEnd), entry.uncompressedSize);
    if (actual !== entry.uncompressedSize) return false;
  }
  return true;
}

/** The entries of a verified package, or null. */
export async function inspectZipPackage(bytes: Uint8Array): Promise<ZipEntry[] | null> {
  const entries = readZipStructure(bytes);
  if (entries === null) return null;
  return (await verifyZipContents(bytes, entries)) ? entries : null;
}

/** Entry names of a structurally sound package (no inflation), or null. */
export function zipEntryNames(bytes: Uint8Array): string[] | null {
  return readZipStructure(bytes)?.map((e) => e.name) ?? null;
}
