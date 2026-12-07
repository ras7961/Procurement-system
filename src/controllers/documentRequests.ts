import { z } from "zod";
import { DOCUMENT_ENTITY_TYPES } from "@/entities/ProcurementDocument";
import { ApiRequestException } from "./apiResponse";

/**
 * Request validation for documents (Stage 8). The file travels as the RAW request body (not multipart), so its size can be limited
 * while it is being read. Metadata comes in the query string. Strict: ownership, status, storage key, checksum, MIME type of the
 * stored file and timestamps can never be supplied by a client (the stored MIME type is decided by the server from the content).
 */
const text = (max: number) => z.string({ error: () => "must be text" }).max(max, `must be at most ${max} characters`);
const entityId = z.string({ error: () => "must be text" }).regex(/^\S{1,100}$/, "is not a valid id");

const uploadQuery = z.object({
  entityType: z.enum(DOCUMENT_ENTITY_TYPES, { error: () => "is not a supported entity type" }),
  entityId,
  category: text(60).min(1, "is required"),
  filename: text(400).min(1, "is required"),
  description: text(500).optional(),
}).strict();
const versionQuery = z.object({ filename: text(400).min(1, "is required"), description: text(500).optional() }).strict();
const listQuery = z.object({ entityType: z.enum(DOCUMENT_ENTITY_TYPES, { error: () => "is not a supported entity type" }), entityId, includeHistory: z.enum(["true", "false"]).optional() }).strict();
const patchBody = z.object({ description: text(500).nullable() }).strict();

function fail(error: z.ZodError): never {
  const problems = new Set(error.issues.map((i) => (i.code === "unrecognized_keys" ? "the request contains fields that are not allowed" : `${i.path.map(String).join(".")} ${i.message}`.trim())));
  throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${[...problems].join("; ")}.`);
}
const asObject = (params: URLSearchParams) => Object.fromEntries([...params.entries()]);
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) fail(r.error);
  return r.data;
}

export const parseUploadQuery = (params: URLSearchParams) => parse(uploadQuery, asObject(params));
export const parseVersionQuery = (params: URLSearchParams) => parse(versionQuery, asObject(params));
export function parseListQuery(params: URLSearchParams) {
  const q = parse(listQuery, asObject(params));
  return { entityType: q.entityType, entityId: q.entityId, includeHistory: q.includeHistory === "true" };
}
export const parseDescriptionPatch = (body: Record<string, unknown>) => parse(patchBody, body);

/** Reads the raw body up to `maxBytes`, stopping as soon as the limit is passed (413). A missing body is an empty file. */
export async function readLimitedBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () => new ApiRequestException("FILE_TOO_LARGE", `The file is larger than the allowed ${Math.floor(maxBytes / (1024 * 1024))} MB.`, 413);
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge();
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel().catch(() => undefined); throw tooLarge(); }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ApiRequestException) throw error;
    throw new ApiRequestException("INVALID_REQUEST", "The request body could not be read.");
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.byteLength; }
  return out;
}
